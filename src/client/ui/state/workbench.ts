import {
  SCHEMA_VERSION,
  type AppInstance,
  type BlankTailTarget,
  type DocumentState,
  type LayoutNode,
  type LocalAppKind,
  type MarkdownViewMode,
  type NewWindowSpec,
  type PaneUiState,
  type WorkPage,
  type Pane,
  type PersistedWorkbenchState,
  type SnapZone,
  type SplitDirection,
  type TerminalTab,
  type WorkbenchState,
  type WindowPlacement,
} from '../../../shared/types'
import {
  activeTerminalTabOf,
  findTerminalTab,
  isTerminalKind,
  terminalTabFromApp,
  terminalTabsOf,
} from '../../../shared/terminalTabs'
import {
  DEFAULT_EDITOR_SETTINGS,
  editorSettingsEqual,
  isValidEditorSettings,
  type EditorSettings,
} from '../../../shared/editorSettings'
import {
  createDefaultWorkbenchSettings,
  isValidWorkbenchSettings,
  workbenchSettingsEqual,
  type WorkbenchSettings,
} from '../../../shared/workbenchSettings'
import { isHtmlPath, isImagePath, isReadonlyDocumentPath } from '../../../shared/fileKinds'
import { isSafeBrowserUrl } from '../../../shared/browserAddress'
import { parentDirectory } from '../../../shared/paths'
import { newId } from './ids'
import {
  chooseInsertionSlot,
  collectBlankTailCandidates,
  collectPaneRects,
  collectPaneIds,
  containsPane,
  DEFAULT_LAYOUT_VIEWPORT,
  dockPaneNode,
  firstPaneId,
  insertPaneInBlankTail,
  type LayoutViewportSize,
  removePaneNode,
  splitById,
  splitPaneNode,
  updateSplitRatioInTree,
} from './layout'

type Page = WorkPage

type Store = {
  panes: Record<string, Pane>
  apps: Record<string, AppInstance>
}

function leaf(paneId: string): LayoutNode {
  return { type: 'pane', paneId }
}

function split(
  direction: SplitDirection,
  ratio: number,
  first: LayoutNode,
  second: LayoutNode,
): LayoutNode {
  return { type: 'split', id: newId('split'), direction, ratio, first, second }
}

function makePane(
  store: Store,
  kind: LocalAppKind,
  extra: Partial<AppInstance> = {},
): string {
  const appId = newId('app')
  const paneId = newId('pane')
  store.apps[appId] = normalizeTerminalApp({ id: appId, kind, ...extra }, paneId)
  store.panes[paneId] = { id: paneId, appId }
  return paneId
}

/**
 * Keep the legacy app fields used by titles/navigation mirrored from the
 * active terminal page. The page list remains the source of truth; moving or
 * merging tabs changes only this projection, never the backend terminal.
 */
function syncTerminalHost(
  app: AppInstance,
  tabs: TerminalTab[],
  activeId: string | undefined,
): AppInstance {
  const active = tabs.find((tab) => tab.id === activeId) ?? tabs[0]
  if (!active) return app
  const next: AppInstance = {
    ...app,
    kind: active.kind,
    terminalTabs: tabs,
    activeTerminalTabId: active.id,
  }
  delete next.title
  delete next.directory
  delete next.sessionId
  delete next.dshTerminalId
  delete next.dshShellPath
  if (active.title !== undefined) next.title = active.title
  if (active.directory !== undefined) next.directory = active.directory
  if (active.sessionId !== undefined) next.sessionId = active.sessionId
  if (active.dshTerminalId !== undefined) next.dshTerminalId = active.dshTerminalId
  if (active.dshShellPath !== undefined) next.dshShellPath = active.dshShellPath
  return next
}

function normalizeTerminalApp(app: AppInstance, fallbackTabId: string): AppInstance {
  if (!isTerminalKind(app.kind)) return app
  if (Array.isArray(app.terminalTabs) && app.terminalTabs.length > 0) {
    const activeId = app.terminalTabs.some((tab) => tab.id === app.activeTerminalTabId)
      ? app.activeTerminalTabId
      : app.terminalTabs[0].id
    return syncTerminalHost(app, app.terminalTabs, activeId)
  }
  const tab = terminalTabFromApp(app, fallbackTabId)
  return syncTerminalHost(app, [tab], tab.id)
}

/**
 * Seed layout. Each page owns its pane arrangement. Each local window owns its
 * directory context; documents remain shared workbench buffers.
 */
export function createInitialState(workspaceRoot: string): WorkbenchState {
  const store: Store = { panes: {}, apps: {} }
  const pages: Page[] = []

  const homeFiles = makePane(store, 'files', { fileRoot: workspaceRoot, showHidden: false })
  const homeEditor = makePane(store, 'editor', { directory: workspaceRoot })
  const homeTerminal = makePane(store, 'terminal', { directory: workspaceRoot })
  pages.push({
    id: newId('page'),
    workspaceNo: 1,
    name: '主页',
    layout: split(
      'row',
      0.19,
      leaf(homeFiles),
      split('row', 0.58, leaf(homeEditor), leaf(homeTerminal)),
    ),
  })

  return {
    schemaVersion: SCHEMA_VERSION,
    workspaceRoot,
    modeEnabled: false,
    pages,
    nextWorkspaceNo: 2,
    activePageId: pages[0].id,
    ...store,
    documents: {},
    editorSettings: { ...DEFAULT_EDITOR_SETTINGS },
    settings: createDefaultWorkbenchSettings(),
    paneUi: {},
    expandedPaneId: null,
    collapsedPaneIds: [],
    focusedPaneId: null,
    pageFocusMemory: {},
    terminalCwds: {},
  }
}

export function isDocumentDirty(document: DocumentState): boolean {
  return document.status === 'ready' && document.content !== document.savedContent
}

export function baseName(path: string): string {
  const bits = path.replace(/\/+$/, '').split('/')
  return bits[bits.length - 1] || path
}

/**
 * The directory a window contributes to its title subtitle and to new-window
 * defaults. Unknown/not-yet-reported directories return undefined; the caller
 * uses the home directory when there is no focus context.
 */
export function paneDirectory(
  state: WorkbenchState,
  paneId: string | null | undefined,
  sessions?: any,
): string | undefined {
  if (!paneId) return undefined
  const pane = state.panes[paneId]
  const app = pane ? state.apps[pane.appId] : undefined
  const terminalTab = activeTerminalTabOf(app, paneId)
  return appDirectory(app, state.terminalCwds[terminalTab?.id ?? paneId], state.workspaceRoot, sessions)
}

/** Directory context of one app, independent from the rest of the workbench state. */
export function appDirectory(
  app: AppInstance | undefined,
  terminalCwd: string | undefined,
  workspaceRoot: string,
  sessions?: any,
): string | undefined {
  if (!app) return undefined
  const absolute = (value: unknown): string | undefined =>
    typeof value === 'string' && value.startsWith('/') ? value : undefined
  if (app.kind === 'files') return absolute(app.fileRoot) ?? absolute(workspaceRoot)
  if (app.kind === 'browser' && app.htmlPath) {
    return absolute(app.directory) ?? absolute(parentDirectory(app.htmlPath)) ?? absolute(workspaceRoot)
  }
  if (app.kind === 'editor' || app.kind === 'image' || app.kind === 'document') {
    return absolute(app.directory)
      ?? (app.filePath ? absolute(parentDirectory(app.filePath)) : undefined)
      ?? absolute(workspaceRoot)
  }
  if (app.kind === 'terminal') {
    return absolute(terminalCwd) ?? absolute(app.directory) ?? absolute(workspaceRoot)
  }
  if (app.kind === 'session') {
    const summary = sessions?.byId?.[app.sessionId ?? '']
    return absolute(summary?.cwd) ?? absolute(app.directory)
  }
  if (app.kind === 'dsh-terminal') {
    const summary = sessions?.byId?.[app.sessionId ?? '']
    return absolute(app.directory) ?? absolute(summary?.cwd) ?? absolute(workspaceRoot)
  }
  return undefined
}

function addDocumentIfNeeded(
  documents: Record<string, DocumentState>,
  path: string,
): Record<string, DocumentState> {
  if (documents[path]) return documents
  return {
    ...documents,
    [path]: {
      path,
      name: baseName(path),
      content: '',
      savedContent: '',
      status: 'loading',
    },
  }
}

function pageContainingPane(state: WorkbenchState, paneId: string): Page | undefined {
  return state.pages.find((page) => collectPaneIds(page.layout).includes(paneId))
}

function replacePage(state: WorkbenchState, page: Page): WorkbenchState {
  return { ...state, pages: state.pages.map((candidate) => (candidate.id === page.id ? page : candidate)) }
}

export type WorkbenchAction =
  | { type: 'hydrate'; state: WorkbenchState }
  | { type: 'setActivePage'; pageId: string }
  | { type: 'reorderPage'; pageId: string; toIndex: number }
  | { type: 'setModeEnabled'; enabled: boolean }
  | { type: 'addPage' }
  | { type: 'addLocalWindow'; kind: LocalAppKind; pageId?: string; autoViewport?: LayoutViewportSize }
  | {
      type: 'createWindow'
      spec: NewWindowSpec
      placement?: WindowPlacement
      /** Measured canvas size used to rank visible blank tails in automatic mode. */
      autoViewport?: LayoutViewportSize
      /** Workspace captured from the source window/dialog; absent keeps legacy active-page behavior. */
      targetPageId?: string
      /** Automatic background work passes false so the user's visible workspace/focus stay put. */
      activate?: boolean
    }
  | {
      type: 'openSessionWindow'
      sessionId: string
      title?: string
      parentSessionId?: string
      mode?: AppInstance['sessionMode']
      placement?: WindowPlacement
      autoViewport?: LayoutViewportSize
      targetPageId?: string
      activate?: boolean
    }
  | {
      type: 'openNativeWindow'
      panelId: string
      title: string
      placement?: WindowPlacement
      autoViewport?: LayoutViewportSize
      targetPageId?: string
      activate?: boolean
    }
  | {
      type: 'openDshTerminalWindow'
      sessionId: string
      terminalId?: string
      shellPath?: string
      title?: string
      directory?: string
      placement?: WindowPlacement
      autoViewport?: LayoutViewportSize
      targetPageId?: string
      activate?: boolean
    }
  | { type: 'newTerminalTab'; paneId: string }
  | { type: 'setActiveTerminalTab'; paneId: string; tabId: string }
  | { type: 'closeTerminalTab'; paneId: string; tabId: string }
  | { type: 'splitTerminalTab'; paneId: string; tabId: string }
  | {
      type: 'moveTerminalTab'
      fromPaneId: string
      tabId: string
      toPaneId: string
      /** Insertion slot in the target window's existing tab order. */
      toIndex?: number
    }
  | { type: 'mergeTerminalWindow'; sourcePaneId: string; targetPaneId: string }
  | {
      type: 'movePane'
      paneId: string
      targetPageId: string
      targetPaneId: string | null
      zone: SnapZone
    }
  | {
      type: 'movePaneToBlankTail'
      paneId: string
      targetPageId: string
      target: BlankTailTarget
    }
  | { type: 'movePaneToNewWorkspace'; paneId: string; name?: string }
  | { type: 'renamePage'; pageId: string; name: string }
  | { type: 'deletePage'; pageId: string }
  | { type: 'focusPane'; paneId: string; clearExpanded?: boolean }
  | { type: 'renameWindow'; paneId: string; title: string }
  | { type: 'setFilesRoot'; paneId: string; root: string }
  | { type: 'setFilesShowHidden'; paneId: string; showHidden: boolean }
  | { type: 'setMarkdownViewMode'; paneId: string; mode: MarkdownViewMode }
  | { type: 'setEditorSettings'; settings: EditorSettings }
  | { type: 'resetEditorSettings' }
  | { type: 'setWorkbenchSettings'; settings: WorkbenchSettings }
  | { type: 'updatePaneUi'; paneId: string; patch: Partial<PaneUiState> }
  | { type: 'setBrowserUrl'; paneId: string; url: string }
  | { type: 'setTerminalCwd'; tabId: string; cwd: string }
  | { type: 'toggleExpand'; paneId: string }
  | { type: 'toggleCollapsed'; paneId: string }
  | { type: 'collapseExpanded' }
  | {
      type: 'splitPane'
      targetPaneId: string
      direction: SplitDirection
      kind: LocalAppKind
    }
  | { type: 'closePane'; paneId: string }
  | { type: 'setRatio'; splitId: string; ratio: number }
  | { type: 'openFile'; paneId: string; path: string }
  | { type: 'openFileSmart'; fromPaneId: string; path: string }
  | { type: 'openLinkedFile'; fromPaneId: string; path: string }
  | { type: 'openFileSource'; fromPaneId: string; path: string }
  | { type: 'openImage'; paneId: string; path: string }
  | { type: 'openDocument'; paneId: string; path: string }
  | { type: 'docLoaded'; path: string; content: string }
  | { type: 'docLoadError'; path: string; error: string }
  | { type: 'docRetry'; path: string }
  | { type: 'docChange'; path: string; content: string }
  | { type: 'docSaved'; path: string; savedContent: string; savedAt: number }
  | { type: 'docRefresh'; path: string; content: string }
  | {
      type: 'applyFileMutation'
      /** Successful moves/renames applied on disk; keys are original absolute paths. */
      moved?: Array<{ from: string; to: string }>
      /** Removed absolute paths; every open file, preview and editor under them closes. */
      removed?: string[]
    }

function splitWithNewApp(
  state: WorkbenchState,
  targetPaneId: string,
  direction: SplitDirection,
  kind: LocalAppKind,
  filePath?: string,
): WorkbenchState {
  const page = pageContainingPane(state, targetPaneId)
  if (!page || !page.layout) return state
  if (kind === 'files') {
    return createAppInPage(state, page, appFromSpec({
      kind: 'files',
      fileRoot: state.workspaceRoot,
      showHidden: state.settings.files.showHiddenByDefault,
    }), { targetPaneId, zone: direction === 'row' ? 'right' : 'bottom' })
  }
  if (kind === 'editor') {
    return createAppInPage(state, page, appFromSpec({
      kind: 'editor',
      directory: filePath ? parentDirectory(filePath) : state.workspaceRoot,
      filePath,
    }), { targetPaneId, zone: direction === 'row' ? 'right' : 'bottom' })
  }
  return createAppInPage(state, page, appFromSpec({
    kind: 'terminal',
    directory: state.workspaceRoot,
  }), { targetPaneId, zone: direction === 'row' ? 'right' : 'bottom' })
}

interface AppLocation {
  page: Page
  paneId: string
  app: AppInstance
}

/** One live Session/terminal window that establishes a Session's workspace ownership. */
export interface SessionWorkspaceLocation {
  pageId: string
  workspaceNo: number
  paneId: string
  appId: string
  kind: 'session' | 'dsh-terminal'
}

function locateApp(state: WorkbenchState, predicate: (app: AppInstance) => boolean): AppLocation | undefined {
  for (const page of state.pages) {
    for (const paneId of collectPaneIds(page.layout)) {
      const pane = state.panes[paneId]
      const app = pane ? state.apps[pane.appId] : undefined
      if (app && predicate(app)) return { page, paneId, app }
    }
  }
  return undefined
}

/**
 * Find where a Session currently lives across every workspace, never merely
 * on the active page. The Session window is the strongest ownership signal;
 * an existing terminal for the Session is the fallback when that window was
 * closed. Moves are reflected immediately because the layout is authoritative.
 */
export function sessionWorkspaceLocation(
  state: WorkbenchState,
  sessionId: string,
): SessionWorkspaceLocation | undefined {
  const sessions: SessionWorkspaceLocation[] = []
  const terminals: SessionWorkspaceLocation[] = []
  for (const page of state.pages) {
    for (const paneId of collectPaneIds(page.layout)) {
      const pane = state.panes[paneId]
      const app = pane ? state.apps[pane.appId] : undefined
      if (!app) continue
      if (app.kind === 'session' && app.sessionId === sessionId) {
        sessions.push({
          pageId: page.id,
          workspaceNo: page.workspaceNo,
          paneId,
          appId: app.id,
          kind: 'session',
        })
        continue
      }
      if (!isTerminalKind(app.kind)) continue
      // A terminal window can keep several DSH sessions alive in background
      // tabs; all of them own the workspace even when their tab is not active.
      const ownsSession = terminalTabsOf(app, paneId).some(
        (tab) => tab.kind === 'dsh-terminal' && tab.sessionId === sessionId,
      )
      if (!ownsSession) continue
      terminals.push({
        pageId: page.id,
        workspaceNo: page.workspaceNo,
        paneId,
        appId: app.id,
        kind: 'dsh-terminal',
      })
    }
  }
  const preferred = (locations: SessionWorkspaceLocation[]) =>
    locations.find((location) => location.paneId === state.focusedPaneId)
    ?? locations.find((location) => location.pageId === state.activePageId)
    ?? locations[0]
  return preferred(sessions) ?? preferred(terminals)
}

function locateDshTerminalTab(
  state: WorkbenchState,
  sessionId: string,
  terminalId: string,
): { location: AppLocation; tabId: string } | undefined {
  for (const page of state.pages) {
    for (const paneId of collectPaneIds(page.layout)) {
      const pane = state.panes[paneId]
      const app = pane ? state.apps[pane.appId] : undefined
      if (!app || !isTerminalKind(app.kind)) continue
      const tab = terminalTabsOf(app, paneId).find(
        (candidate) => candidate.kind === 'dsh-terminal'
          && candidate.sessionId === sessionId
          && candidate.dshTerminalId === terminalId,
      )
      if (tab) return { location: { page, paneId, app }, tabId: tab.id }
    }
  }
  return undefined
}

function focusTerminalTab(state: WorkbenchState, location: AppLocation, tabId: string): WorkbenchState {
  const tabs = terminalTabsOf(location.app, location.paneId)
  if (!tabs.some((tab) => tab.id === tabId)) return state
  const app = syncTerminalHost(location.app, tabs, tabId)
  const wasCollapsed = state.collapsedPaneIds.includes(location.paneId)
  const pageChanged = state.activePageId !== location.page.id
  return {
    ...state,
    activePageId: location.page.id,
    focusedPaneId: location.paneId,
    collapsedPaneIds: wasCollapsed
      ? state.collapsedPaneIds.filter((paneId) => paneId !== location.paneId)
      : state.collapsedPaneIds,
    expandedPaneId: pageChanged ? null : state.expandedPaneId,
    apps: { ...state.apps, [app.id]: app },
  }
}

/**
 * Resolve an explicit creation target. A supplied page id must still exist;
 * a placement target determines the page from its owning layout. Only callers
 * with neither fall back to the active page.
 */
function targetPage(
  state: WorkbenchState,
  pageId: string | undefined,
  placement?: WindowPlacement,
): Page | undefined {
  if (pageId !== undefined) return state.pages.find((page) => page.id === pageId)
  if (placement?.targetPaneId) return pageContainingPane(state, placement.targetPaneId)
  return state.pages.find((page) => page.id === state.activePageId) ?? state.pages[0]
}

function layoutAcceptingNewPane(
  layout: LayoutNode | null,
  paneId: string,
  collapsed: ReadonlySet<string>,
  viewport: LayoutViewportSize,
): LayoutNode {
  if (!layout) return leaf(paneId)
  for (const candidate of collectBlankTailCandidates(layout, collapsed, viewport)) {
    const inserted = insertPaneInBlankTail(
      layout,
      candidate.target,
      paneId,
      newId('split'),
      collapsed,
    )
    if (inserted) return inserted
  }
  const choice = chooseInsertionSlot(layout)
  if (!choice) return leaf(paneId)
  return dockPaneNode(layout, choice.targetPaneId, choice.zone, paneId, newId('split')) ?? leaf(paneId)
}

function isAbsoluteFileSystemPath(value: string | undefined): value is string {
  return typeof value === 'string' && value.startsWith('/') && !value.includes('\0')
}

function appFromSpec(spec: NewWindowSpec): AppInstance {
  const id = newId('app')
  if (spec.kind === 'files') {
    return { id, kind: 'files', fileRoot: spec.fileRoot, showHidden: spec.showHidden === true }
  }
  if (spec.kind === 'editor') {
    return {
      id,
      kind: 'editor',
      directory: spec.directory,
      ...(spec.filePath ? { filePath: spec.filePath } : {}),
    }
  }
  if (spec.kind === 'image') {
    return {
      id,
      kind: 'image',
      directory: spec.directory,
      filePath: spec.filePath,
    }
  }
  if (spec.kind === 'document') {
    return {
      id,
      kind: 'document',
      directory: spec.directory,
      filePath: spec.filePath,
    }
  }
  if (spec.kind === 'terminal') return { id, kind: 'terminal', directory: spec.directory }
  if (spec.kind === 'browser') {
    if (spec.htmlPath && spec.directory) {
      return {
        id,
        kind: 'browser',
        directory: spec.directory,
        htmlPath: spec.htmlPath,
      }
    }
    return { id, kind: 'browser', ...(spec.url ? { browserUrl: spec.url } : {}) }
  }
  if (spec.kind === 'session') {
    return {
      id,
      kind: 'session',
      sessionId: spec.sessionId,
      title: spec.title?.trim() || '会话',
      ...(spec.directory ? { directory: spec.directory } : {}),
    }
  }
  return { id, kind: 'dsh-page', panelId: spec.panelId, title: spec.title.trim() || 'DSH 页面' }
}

function appSpecIsWellFormed(spec: NewWindowSpec): boolean {
  if (spec.kind === 'files') return isAbsoluteFileSystemPath(spec.fileRoot)
  if (spec.kind === 'editor') {
    return isAbsoluteFileSystemPath(spec.directory)
      && (spec.filePath === undefined || isAbsoluteFileSystemPath(spec.filePath))
  }
  if (spec.kind === 'image') {
    return isAbsoluteFileSystemPath(spec.directory) && isAbsoluteFileSystemPath(spec.filePath)
  }
  if (spec.kind === 'document') {
    return isAbsoluteFileSystemPath(spec.directory) && isAbsoluteFileSystemPath(spec.filePath)
  }
  if (spec.kind === 'terminal') return isAbsoluteFileSystemPath(spec.directory)
  if (spec.kind === 'browser') {
    if (spec.htmlPath !== undefined) {
      return (
        spec.url === undefined
        && isHtmlPath(spec.htmlPath)
        && isAbsoluteFileSystemPath(spec.htmlPath)
        && spec.directory !== undefined
        && isAbsoluteFileSystemPath(spec.directory)
      )
    }
    return spec.url === undefined || isSafeBrowserUrl(spec.url)
  }
  if (spec.kind === 'session') {
    return spec.sessionId.length > 0
      && (spec.directory === undefined || isAbsoluteFileSystemPath(spec.directory))
  }
  return spec.panelId.length > 0
}

/**
 * Open a new window as a tiled sibling in the supplied workspace. Empty
 * workspaces are filled. With an explicit placement the incoming window takes
 * the requested half of a target; without one the geometric heuristic chooses
 * a comfortable edge.
 */
function createAppInPage(
  state: WorkbenchState,
  page: Page,
  app: AppInstance,
  placement?: WindowPlacement,
  activate: boolean = true,
  autoViewport: LayoutViewportSize = DEFAULT_LAYOUT_VIEWPORT,
): WorkbenchState {
  const paneId = newId('pane')
  const normalizedApp = normalizeTerminalApp(app, paneId)
  const pane: Pane = { id: paneId, appId: normalizedApp.id }
  let layout: LayoutNode | null
  if (page.layout === null) {
    layout = leaf(paneId)
  } else if (!placement) {
    layout = layoutAcceptingNewPane(
      page.layout,
      paneId,
      new Set(state.collapsedPaneIds),
      autoViewport,
    )
  } else if (placement.blankTail) {
    const inserted = insertPaneInBlankTail(
      page.layout,
      placement.blankTail,
      paneId,
      newId('split'),
      new Set(state.collapsedPaneIds),
    )
    if (!inserted) return state
    layout = inserted
  } else {
    if (placement.zone === 'fill' || !placement.targetPaneId) return state
    layout = dockPaneNode(
      page.layout,
      placement.targetPaneId,
      placement.zone,
      paneId,
      newId('split'),
    )
    if (!layout) return state
  }
  const activeTab = activeTerminalTabOf(normalizedApp, paneId)
  const terminalCwds = activeTab?.kind === 'terminal' && activeTab.directory
    ? { ...state.terminalCwds, [activeTab.id]: activeTab.directory }
    : state.terminalCwds
  const next: WorkbenchState = {
    ...state,
    pages: state.pages.map((candidate) => (candidate.id === page.id ? { ...candidate, layout } : candidate)),
    panes: { ...state.panes, [pane.id]: pane },
    apps: { ...state.apps, [normalizedApp.id]: normalizedApp },
    documents: normalizedApp.kind === 'editor' && normalizedApp.filePath
      ? addDocumentIfNeeded(state.documents, normalizedApp.filePath)
      : state.documents,
    terminalCwds,
  }
  return activate
    ? { ...next, activePageId: page.id, expandedPaneId: null, focusedPaneId: paneId }
    : next
}

function insertNewApp(
  state: WorkbenchState,
  page: Page,
  app: AppInstance,
  autoViewport?: LayoutViewportSize,
): WorkbenchState {
  return createAppInPage(state, page, app, undefined, true, autoViewport)
}

function focusExistingApp(state: WorkbenchState, existing: AppLocation): WorkbenchState {
  const pageChanged = state.activePageId !== existing.page.id
  const wasCollapsed = state.collapsedPaneIds.includes(existing.paneId)
  if (!pageChanged && state.focusedPaneId === existing.paneId && !wasCollapsed) return state
  return {
    ...state,
    activePageId: existing.page.id,
    focusedPaneId: existing.paneId,
    collapsedPaneIds: wasCollapsed
      ? state.collapsedPaneIds.filter((paneId) => paneId !== existing.paneId)
      : state.collapsedPaneIds,
    expandedPaneId: pageChanged ? null : state.expandedPaneId,
  }
}

/** Opening an existing target window always brings a rolled-up pane back. */
function revealCollapsedPane(paneIds: string[], paneId: string): string[] {
  return paneIds.includes(paneId) ? paneIds.filter((candidate) => candidate !== paneId) : paneIds
}

function focusPaneInPage(
  state: WorkbenchState,
  page: Page,
  paneId: string,
): WorkbenchState {
  const collapsedPaneIds = revealCollapsedPane(state.collapsedPaneIds, paneId)
  if (
    state.activePageId === page.id
    && state.focusedPaneId === paneId
    && state.expandedPaneId === null
    && collapsedPaneIds === state.collapsedPaneIds
  ) {
    return state
  }
  return {
    ...state,
    activePageId: page.id,
    focusedPaneId: paneId,
    expandedPaneId: null,
    collapsedPaneIds,
  }
}

/** Open a local HTML file in the workbench browser, reusing one window per file. */
function openHtmlPreviewInPage(
  state: WorkbenchState,
  page: Page,
  fromPaneId: string,
  path: string,
  placement: 'row' | 'aspect',
): WorkbenchState {
  if (!page.layout) return state
  const existing = collectPaneIds(page.layout).find((paneId) => {
    const pane = state.panes[paneId]
    const app = pane ? state.apps[pane.appId] : undefined
    return app?.kind === 'browser' && app.htmlPath === path
  })
  if (existing) return focusPaneInPage(state, page, existing)

  const app: AppInstance = {
    id: newId('app'),
    kind: 'browser',
    htmlPath: path,
    directory: parentDirectory(path),
  }
  const paneId = newId('pane')
  let direction: SplitDirection = 'row'
  if (placement === 'aspect') {
    const sourceRect = collectPaneRects(page.layout).find((entry) => entry.paneId === fromPaneId)?.rect
    direction = sourceRect && sourceRect.width >= sourceRect.height * 0.9 ? 'row' : 'column'
  }
  const layout = splitPaneNode(
    page.layout,
    fromPaneId,
    direction,
    paneId,
    newId('split'),
    0.42,
  ) ?? layoutAcceptingNewPane(
    page.layout,
    paneId,
    new Set(state.collapsedPaneIds),
    DEFAULT_LAYOUT_VIEWPORT,
  )
  return {
    ...state,
    pages: state.pages.map((candidate) =>
      candidate.id === page.id ? { ...candidate, layout } : candidate,
    ),
    apps: { ...state.apps, [app.id]: app },
    panes: { ...state.panes, [paneId]: { id: paneId, appId: app.id } },
    activePageId: page.id,
    focusedPaneId: paneId,
    expandedPaneId: null,
  }
}

/** Explicitly open/switch to editable source, never running the file as a page. */
function openEditableSourceInPage(
  state: WorkbenchState,
  page: Page,
  fromPaneId: string,
  path: string,
): WorkbenchState {
  if (!page.layout) return state
  const existing = collectPaneIds(page.layout).find((paneId) => {
    const pane = state.panes[paneId]
    return pane ? state.apps[pane.appId]?.kind === 'editor' : false
  })
  if (existing) {
    const opened = workbenchReducer(state, { type: 'openFile', paneId: existing, path })
    if (opened === state) return state
    return { ...opened, activePageId: page.id, expandedPaneId: null }
  }
  const app: AppInstance = {
    id: newId('app'),
    kind: 'editor',
    filePath: path,
    directory: parentDirectory(path),
  }
  const paneId = newId('pane')
  const sourceRect = collectPaneRects(page.layout).find((entry) => entry.paneId === fromPaneId)?.rect
  const direction: SplitDirection = sourceRect && sourceRect.width >= sourceRect.height * 0.9
    ? 'row'
    : 'column'
  const layout = splitPaneNode(
    page.layout,
    fromPaneId,
    direction,
    paneId,
    newId('split'),
    0.42,
  ) ?? layoutAcceptingNewPane(
    page.layout,
    paneId,
    new Set(state.collapsedPaneIds),
    DEFAULT_LAYOUT_VIEWPORT,
  )
  return {
    ...state,
    pages: state.pages.map((candidate) =>
      candidate.id === page.id ? { ...candidate, layout } : candidate,
    ),
    apps: { ...state.apps, [app.id]: app },
    panes: { ...state.panes, [paneId]: { id: paneId, appId: app.id } },
    documents: addDocumentIfNeeded(state.documents, path),
    activePageId: page.id,
    focusedPaneId: paneId,
    expandedPaneId: null,
  }
}

interface PathMove {
  from: string
  to: string
}

function remapFilePath(path: string, moves: readonly PathMove[]): string {
  for (const move of moves) {
    if (path === move.from) return move.to
    if (move.from !== '/' && path.startsWith(`${move.from}/`)) {
      return `${move.to}${path.slice(move.from.length)}`
    }
  }
  return path
}

function removalContaining(path: string, removed: readonly string[]): string | undefined {
  return removed
    .filter((root) => path === root || (root !== '/' && path.startsWith(`${root}/`)))
    .sort((left, right) => right.length - left.length)[0]
}

function survivingAncestor(path: string, removed: readonly string[]): string {
  let candidate = path
  while (removalContaining(candidate, removed)) {
    const parent = parentDirectory(candidate)
    if (parent === candidate) return '/'
    candidate = parent
  }
  return candidate
}

/**
 * Carry derived UI/open-document state across a successful file-tree
 * mutation. Moving/renaming keeps dirty buffers and their view anchors alive
 * under the new absolute key; deleting closes viewers of removed files and
 * retargets a Files window that was rooted inside the removed tree.
 */
function applyFileMutation(
  state: WorkbenchState,
  moves: readonly PathMove[],
  removed: readonly string[],
): WorkbenchState {
  if (moves.length === 0 && removed.length === 0) return state
  const sortedMoves = [...moves].sort((left, right) => right.from.length - left.from.length)
  const mapped = (path: string): string => remapFilePath(path, sortedMoves)
  const isRemoved = (path: string): boolean => removalContaining(path, removed) !== undefined

  const documents: WorkbenchState['documents'] = {}
  for (const document of Object.values(state.documents)) {
    const nextPath = mapped(document.path)
    if (isRemoved(nextPath)) continue
    if (nextPath === document.path) documents[document.path] = document
    else documents[nextPath] = { ...document, path: nextPath, name: baseName(nextPath) }
  }

  let apps = state.apps
  let appsChanged = false
  const nextApps: WorkbenchState['apps'] = {}
  const closeByApp = new Set<string>()
  for (const app of Object.values(state.apps)) {
    let next = app
    const filePath = app.filePath === undefined ? undefined : mapped(app.filePath)
    const htmlPath = app.htmlPath === undefined ? undefined : mapped(app.htmlPath)
    const fileRoot = app.fileRoot === undefined ? undefined : mapped(app.fileRoot)
    const directory = app.directory === undefined ? undefined : mapped(app.directory)
    if (filePath !== app.filePath) next = { ...next, filePath }
    if (htmlPath !== app.htmlPath) next = { ...next, htmlPath }
    if (fileRoot !== app.fileRoot) next = { ...next, fileRoot }
    if (directory !== app.directory) next = { ...next, directory }
    if (isTerminalKind(next.kind) && next.terminalTabs) {
      let tabsChanged = false
      const mappedTabs = next.terminalTabs.map((tab) => {
        if (tab.directory === undefined) return tab
        const nextDirectory = mapped(tab.directory)
        if (nextDirectory === tab.directory) return tab
        tabsChanged = true
        return { ...tab, directory: nextDirectory }
      })
      if (tabsChanged) {
        next = syncTerminalHost(next, mappedTabs, next.activeTerminalTabId)
      }
    }
    if (next.kind === 'editor' || next.kind === 'image' || next.kind === 'document') {
      if (next.filePath && isRemoved(next.filePath)) {
        closeByApp.add(next.id)
      } else if (filePath !== app.filePath && next.filePath) {
        next = { ...next, directory: parentDirectory(next.filePath) }
      }
    }
    if (next.kind === 'browser' && next.htmlPath) {
      if (isRemoved(next.htmlPath)) closeByApp.add(next.id)
      else if (htmlPath !== app.htmlPath) next = { ...next, directory: parentDirectory(next.htmlPath) }
    }
    if (next.kind === 'files' && next.fileRoot && isRemoved(next.fileRoot)) {
      next = { ...next, fileRoot: survivingAncestor(next.fileRoot, removed) }
    }
    if (next !== app) appsChanged = true
    nextApps[app.id] = next
  }
  if (appsChanged) apps = nextApps

  const paneUi: WorkbenchState['paneUi'] = {}
  let paneUiChanged = false
  for (const [paneId, ui] of Object.entries(state.paneUi)) {
    let next = ui
    if (ui.editorPath !== undefined) {
      const editorPath = mapped(ui.editorPath)
      if (editorPath !== ui.editorPath) next = { ...next, editorPath }
    }
    if (ui.filesExpandedPaths) {
      const mappedPaths = Array.from(new Set(ui.filesExpandedPaths
        .map(mapped)
        .filter((path) => !isRemoved(path))))
      if (mappedPaths.length !== ui.filesExpandedPaths.length
        || mappedPaths.some((path, index) => path !== ui.filesExpandedPaths?.[index])) {
        next = { ...next, filesExpandedPaths: mappedPaths }
      }
    }
    if (next !== ui) paneUiChanged = true
    paneUi[paneId] = next
  }

  const terminalCwds: WorkbenchState['terminalCwds'] = {}
  let cwdsChanged = false
  for (const [paneId, cwd] of Object.entries(state.terminalCwds)) {
    const nextCwd = mapped(cwd)
    if (nextCwd !== cwd) cwdsChanged = true
    terminalCwds[paneId] = nextCwd
  }
  const workspaceRoot = mapped(state.workspaceRoot)
  let next: WorkbenchState = {
    ...state,
    workspaceRoot: isRemoved(workspaceRoot) ? survivingAncestor(workspaceRoot, removed) : workspaceRoot,
    apps,
    documents,
    paneUi: paneUiChanged ? paneUi : state.paneUi,
    terminalCwds: cwdsChanged ? terminalCwds : state.terminalCwds,
  }
  for (const [paneId, pane] of Object.entries(state.panes)) {
    if (closeByApp.has(pane.appId)) {
      next = workbenchReducer(next, { type: 'closePane', paneId })
    }
  }
  return next
}

function closePaneInState(state: WorkbenchState, paneId: string): WorkbenchState {
  const page = pageContainingPane(state, paneId)
  const pane = state.panes[paneId]
  if (!page || !pane || !page.layout) return state
  const app = state.apps[pane.appId]
  const layout = removePaneNode(page.layout, paneId)
  const panes = { ...state.panes }
  delete panes[paneId]
  const apps = { ...state.apps }
  delete apps[pane.appId]
  const stillUsedPaths = new Set(
    Object.values(apps)
      .filter((candidate) => candidate.kind === 'editor' && candidate.filePath)
      .map((candidate) => candidate.filePath as string),
  )
  const documents = Object.fromEntries(
    Object.entries(state.documents).filter(([path]) => stillUsedPaths.has(path)),
  )
  const terminalCwds = { ...state.terminalCwds }
  delete terminalCwds[paneId]
  if (app) {
    for (const tab of terminalTabsOf(app, paneId)) delete terminalCwds[tab.id]
  }
  const paneUi = { ...state.paneUi }
  delete paneUi[paneId]
  return {
    ...state,
    ...replacePage(state, { ...page, layout }),
    panes,
    apps,
    documents,
    paneUi,
    terminalCwds,
    collapsedPaneIds: state.collapsedPaneIds.filter((id) => id !== paneId),
    focusedPaneId: state.focusedPaneId === paneId ? null : state.focusedPaneId,
    expandedPaneId: state.expandedPaneId === paneId ? null : state.expandedPaneId,
  }
}

function addTerminalTabInState(state: WorkbenchState, paneId: string): WorkbenchState {
  const pane = state.panes[paneId]
  const app = pane ? state.apps[pane.appId] : undefined
  if (!app || !isTerminalKind(app.kind)) return state
  const tabs = terminalTabsOf(app, paneId)
  const active = activeTerminalTabOf(app, paneId)
  if (!active) return state
  const id = newId('tab')
  let tab: TerminalTab
  if (active.kind === 'terminal') {
    const directory = state.terminalCwds[active.id] ?? active.directory ?? state.workspaceRoot
    tab = { id, kind: 'terminal', directory }
  } else {
    if (!active.sessionId) return state
    tab = {
      id,
      kind: 'dsh-terminal',
      sessionId: active.sessionId,
      title: 'DSH 终端',
      ...(active.directory !== undefined ? { directory: active.directory } : {}),
      ...(active.dshShellPath !== undefined ? { dshShellPath: active.dshShellPath } : {}),
    }
  }
  const nextApp = syncTerminalHost(app, [...tabs, tab], tab.id)
  const terminalCwds = tab.kind === 'terminal' && tab.directory
    ? { ...state.terminalCwds, [tab.id]: tab.directory }
    : state.terminalCwds
  return {
    ...state,
    apps: { ...state.apps, [app.id]: nextApp },
    terminalCwds,
    focusedPaneId: paneId,
    collapsedPaneIds: state.collapsedPaneIds.filter((id) => id !== paneId),
  }
}

function selectTerminalTabInState(
  state: WorkbenchState,
  paneId: string,
  tabId: string,
): WorkbenchState {
  const pane = state.panes[paneId]
  const app = pane ? state.apps[pane.appId] : undefined
  if (!app || !isTerminalKind(app.kind)) return state
  const tabs = terminalTabsOf(app, paneId)
  if (!tabs.some((tab) => tab.id === tabId)) return state
  const wasCollapsed = state.collapsedPaneIds.includes(paneId)
  if (
    app.activeTerminalTabId === tabId
    && state.focusedPaneId === paneId
    && !wasCollapsed
  ) {
    return state
  }
  const nextApp = syncTerminalHost(app, tabs, tabId)
  return {
    ...state,
    apps: { ...state.apps, [app.id]: nextApp },
    focusedPaneId: paneId,
    collapsedPaneIds: wasCollapsed
      ? state.collapsedPaneIds.filter((id) => id !== paneId)
      : state.collapsedPaneIds,
  }
}

function closeTerminalTabInState(
  state: WorkbenchState,
  paneId: string,
  tabId: string,
): WorkbenchState {
  const pane = state.panes[paneId]
  const app = pane ? state.apps[pane.appId] : undefined
  if (!app || !isTerminalKind(app.kind)) return state
  const tabs = terminalTabsOf(app, paneId)
  const index = tabs.findIndex((tab) => tab.id === tabId)
  if (index < 0) return state
  if (tabs.length <= 1) return closePaneInState(state, paneId)
  const remaining = tabs.filter((tab) => tab.id !== tabId)
  const activeId = app.activeTerminalTabId === tabId
    ? (remaining[Math.min(index, remaining.length - 1)] ?? remaining[remaining.length - 1]).id
    : app.activeTerminalTabId
  const nextApp = syncTerminalHost(app, remaining, activeId)
  const terminalCwds = { ...state.terminalCwds }
  delete terminalCwds[tabId]
  return {
    ...state,
    apps: { ...state.apps, [app.id]: nextApp },
    terminalCwds,
    focusedPaneId: paneId,
    collapsedPaneIds: state.collapsedPaneIds.filter((id) => id !== paneId),
  }
}

function splitTerminalTabInState(
  state: WorkbenchState,
  paneId: string,
  tabId: string,
): WorkbenchState {
  const page = pageContainingPane(state, paneId)
  const pane = state.panes[paneId]
  const app = pane ? state.apps[pane.appId] : undefined
  if (!page || !page.layout || !app || !isTerminalKind(app.kind)) return state
  const tabs = terminalTabsOf(app, paneId)
  const index = tabs.findIndex((tab) => tab.id === tabId)
  // A window cannot be split into an empty window and a new window. Moving a
  // sole page into another window is supported through merge/move instead.
  if (index < 0 || tabs.length <= 1) return state
  const moved = tabs[index]
  const remaining = tabs.filter((tab) => tab.id !== tabId)
  const sourceActive = app.activeTerminalTabId === tabId
    ? (remaining[Math.min(index, remaining.length - 1)] ?? remaining[remaining.length - 1]).id
    : app.activeTerminalTabId
  const sourceApp = syncTerminalHost(app, remaining, sourceActive)
  const newPaneId = newId('pane')
  const newAppId = newId('app')
  const newApp = syncTerminalHost({ id: newAppId, kind: moved.kind }, [moved], moved.id)
  const docked = dockPaneNode(page.layout, paneId, 'right', newPaneId, newId('split'))
  const layout = docked ?? layoutAcceptingNewPane(
    page.layout,
    newPaneId,
    new Set(state.collapsedPaneIds),
    DEFAULT_LAYOUT_VIEWPORT,
  )
  if (!layout) return state
  return {
    ...state,
    pages: state.pages.map((candidate) =>
      candidate.id === page.id ? { ...candidate, layout } : candidate,
    ),
    panes: { ...state.panes, [newPaneId]: { id: newPaneId, appId: newAppId } },
    apps: { ...state.apps, [app.id]: sourceApp, [newAppId]: newApp },
    activePageId: page.id,
    focusedPaneId: newPaneId,
    collapsedPaneIds: state.collapsedPaneIds.filter((id) => id !== newPaneId),
    expandedPaneId: state.expandedPaneId === paneId ? null : state.expandedPaneId,
  }
}

function moveTerminalTabInState(
  state: WorkbenchState,
  fromPaneId: string,
  tabId: string,
  toPaneId: string,
  toIndex: number | undefined,
): WorkbenchState {
  const sourcePage = pageContainingPane(state, fromPaneId)
  const targetPage = pageContainingPane(state, toPaneId)
  const sourcePane = state.panes[fromPaneId]
  const targetPane = state.panes[toPaneId]
  const sourceApp = sourcePane ? state.apps[sourcePane.appId] : undefined
  const targetApp = targetPane ? state.apps[targetPane.appId] : undefined
  if (
    !sourcePage || !targetPage || !sourcePane || !targetPane
    || !sourceApp || !targetApp
    || !isTerminalKind(sourceApp.kind) || !isTerminalKind(targetApp.kind)
  ) {
    return state
  }
  const sourceTabs = terminalTabsOf(sourceApp, fromPaneId)
  const targetTabs = terminalTabsOf(targetApp, toPaneId)
  const fromIndex = sourceTabs.findIndex((tab) => tab.id === tabId)
  if (fromIndex < 0) return state
  const tab = sourceTabs[fromIndex]

  if (fromPaneId === toPaneId) {
    if (toIndex === undefined) return state
    const remaining = sourceTabs.filter((_, index) => index !== fromIndex)
    const rawSlot = Math.max(0, Math.min(sourceTabs.length, toIndex))
    const insert = rawSlot - (fromIndex < rawSlot ? 1 : 0)
    if (insert === fromIndex) return state
    const nextTabs = [...remaining]
    nextTabs.splice(Math.max(0, Math.min(remaining.length, insert)), 0, tab)
    const nextApp = syncTerminalHost(sourceApp, nextTabs, sourceApp.activeTerminalTabId)
    return { ...state, apps: { ...state.apps, [sourceApp.id]: nextApp } }
  }

  if (targetTabs.some((candidate) => candidate.id === tabId)) return state
  const insert = toIndex === undefined
    ? targetTabs.length
    : Math.max(0, Math.min(targetTabs.length, toIndex))
  const nextTargetTabs = [...targetTabs]
  nextTargetTabs.splice(insert, 0, tab)
  const apps = {
    ...state.apps,
    [targetApp.id]: syncTerminalHost(targetApp, nextTargetTabs, tab.id),
  }
  const remaining = sourceTabs.filter((_, index) => index !== fromIndex)
  let pages = state.pages
  const panes = { ...state.panes }
  let removedSource = false
  if (remaining.length === 0) {
    const sourceLayout = sourcePage.layout ? removePaneNode(sourcePage.layout, fromPaneId) : null
    pages = pages.map((page) =>
      page.id === sourcePage.id ? { ...page, layout: sourceLayout } : page,
    )
    delete panes[fromPaneId]
    delete apps[sourceApp.id]
    removedSource = true
  } else {
    const activeRemoved = activeTerminalTabOf(sourceApp, fromPaneId)?.id === tabId
    const nextActive = activeRemoved
      ? (remaining[Math.min(fromIndex, remaining.length - 1)] ?? remaining[remaining.length - 1]).id
      : sourceApp.activeTerminalTabId
    apps[sourceApp.id] = syncTerminalHost(sourceApp, remaining, nextActive)
  }
  return {
    ...state,
    pages,
    panes,
    apps,
    activePageId: targetPage.id,
    focusedPaneId: toPaneId,
    collapsedPaneIds: state.collapsedPaneIds.filter(
      (paneId) => paneId !== toPaneId && (!removedSource || paneId !== fromPaneId),
    ),
    expandedPaneId: state.expandedPaneId === toPaneId ? toPaneId : null,
  }
}

function mergeTerminalWindowsInState(
  state: WorkbenchState,
  sourcePaneId: string,
  targetPaneId: string,
): WorkbenchState {
  if (sourcePaneId === targetPaneId) return state
  const sourcePage = pageContainingPane(state, sourcePaneId)
  const targetPage = pageContainingPane(state, targetPaneId)
  const sourcePane = state.panes[sourcePaneId]
  const targetPane = state.panes[targetPaneId]
  const sourceApp = sourcePane ? state.apps[sourcePane.appId] : undefined
  const targetApp = targetPane ? state.apps[targetPane.appId] : undefined
  if (
    !sourcePage || !targetPage || !sourcePane || !targetPane
    || !sourceApp || !targetApp
    || !isTerminalKind(sourceApp.kind) || !isTerminalKind(targetApp.kind)
    || !sourcePage.layout
  ) {
    return state
  }
  const sourceTabs = terminalTabsOf(sourceApp, sourcePaneId)
  const targetTabs = terminalTabsOf(targetApp, targetPaneId)
  if (sourceTabs.some((tab) => targetTabs.some((candidate) => candidate.id === tab.id))) return state
  const mergedTabs = [...targetTabs, ...sourceTabs]
  const targetActive = activeTerminalTabOf(targetApp, targetPaneId)?.id ?? targetTabs[0]?.id
  const nextTarget = syncTerminalHost(targetApp, mergedTabs, targetActive)
  const sourceLayout = removePaneNode(sourcePage.layout, sourcePaneId)
  const pages = state.pages.map((page) =>
    page.id === sourcePage.id ? { ...page, layout: sourceLayout } : page,
  )
  const panes = { ...state.panes }
  delete panes[sourcePaneId]
  const apps = { ...state.apps, [targetApp.id]: nextTarget }
  delete apps[sourceApp.id]
  return {
    ...state,
    pages,
    panes,
    apps,
    activePageId: targetPage.id,
    focusedPaneId: targetPaneId,
    collapsedPaneIds: state.collapsedPaneIds.filter(
      (paneId) => paneId !== sourcePaneId && paneId !== targetPaneId,
    ),
    expandedPaneId: state.expandedPaneId === targetPaneId ? targetPaneId : null,
  }
}

/**
 * Pure state transition for the whole workbench. Async work (disk reads, PTY
 * startup) lives in components and reports back with small success/error
 * actions; this function only computes deterministic next states.
 */
export function workbenchReducer(state: WorkbenchState, action: WorkbenchAction): WorkbenchState {
  const next = reduceWorkbench(state, action)
  return synchronizeFocusMemory(state, next, action)
}

function synchronizeFocusMemory(
  previous: WorkbenchState,
  next: WorkbenchState,
  action: WorkbenchAction,
): WorkbenchState {
  if (next === previous || action.type === 'hydrate') return next
  let memory = next.pageFocusMemory
  let changed = false
  const write = (pageId: string, paneId: string | null): void => {
    if (paneId === null) {
      if (pageId in memory) {
        if (memory === next.pageFocusMemory) memory = { ...memory }
        delete memory[pageId]
        changed = true
      }
      return
    }
    if (memory[pageId] === paneId) return
    if (memory === next.pageFocusMemory) memory = { ...memory }
    memory[pageId] = paneId
    changed = true
  }
  const pageIds = new Set(next.pages.map((page) => page.id))
  for (const [pageId, paneId] of Object.entries(memory)) {
    if (!pageIds.has(pageId)) {
      write(pageId, null)
      continue
    }
    const page = next.pages.find((candidate) => candidate.id === pageId)
    if (!page || !collectPaneIds(page.layout).includes(paneId)) write(pageId, null)
  }
  if (next.focusedPaneId) {
    const focusedPage = pageContainingPane(next, next.focusedPaneId)
    if (focusedPage) write(focusedPage.id, next.focusedPaneId)
  }
  return changed ? { ...next, pageFocusMemory: memory } : next
}

function reduceWorkbench(state: WorkbenchState, action: WorkbenchAction): WorkbenchState {
  switch (action.type) {
    case 'hydrate':
      return action.state

    case 'setActivePage': {
      if (action.pageId === state.activePageId) return state
      const page = state.pages.find((candidate) => candidate.id === action.pageId)
      if (!page) return state
      const remembered = state.pageFocusMemory[action.pageId]
      const focusedPaneId = remembered && collectPaneIds(page.layout).includes(remembered)
        ? remembered
        : null
      return { ...state, activePageId: action.pageId, focusedPaneId, expandedPaneId: null }
    }

    case 'reorderPage': {
      const fromIndex = state.pages.findIndex((page) => page.id === action.pageId)
      if (
        fromIndex < 0
        || !Number.isInteger(action.toIndex)
        || action.toIndex < 0
        || action.toIndex >= state.pages.length
        || action.toIndex === fromIndex
      ) {
        return state
      }
      const pages = [...state.pages]
      const [moved] = pages.splice(fromIndex, 1)
      if (!moved) return state
      pages.splice(action.toIndex, 0, moved)
      return { ...state, pages }
    }

    case 'setModeEnabled':
      return state.modeEnabled === action.enabled ? state : { ...state, modeEnabled: action.enabled }

    case 'addPage': {
      const page: Page = {
        id: newId('page'),
        workspaceNo: state.nextWorkspaceNo,
        name: '工作区',
        layout: null,
      }
      return {
        ...state,
        pages: [...state.pages, page],
        nextWorkspaceNo: state.nextWorkspaceNo + 1,
        activePageId: page.id,
        focusedPaneId: null,
        expandedPaneId: null,
      }
    }

    case 'addLocalWindow': {
      const page = action.pageId
        ? state.pages.find((candidate) => candidate.id === action.pageId)
        : state.pages.find((candidate) => candidate.id === state.activePageId)
      if (!page || !['files', 'editor', 'terminal'].includes(action.kind)) return state
      const app = appFromSpec(
        action.kind === 'files'
          ? {
              kind: 'files',
              fileRoot: state.workspaceRoot,
              showHidden: state.settings.files.showHiddenByDefault,
            }
          : { kind: action.kind, directory: state.workspaceRoot },
      )
      return insertNewApp(state, page, app, action.autoViewport)
    }

    case 'createWindow': {
      const spec = action.spec
      if (!appSpecIsWellFormed(spec)) return state
      if (spec.kind === 'session') {
        const existing = locateApp(
          state,
          (app) => app.kind === 'session' && app.sessionId === spec.sessionId,
        )
        if (existing) return focusExistingApp(state, existing)
      }
      if (spec.kind === 'dsh-page') {
        const existing = locateApp(
          state,
          (app) => app.kind === 'dsh-page' && app.panelId === spec.panelId,
        )
        if (existing) return focusExistingApp(state, existing)
      }
      const page = targetPage(state, action.targetPageId, action.placement)
      if (!page) return state
      return createAppInPage(
        state,
        page,
        appFromSpec(spec),
        action.placement,
        action.activate !== false,
        action.autoViewport,
      )
    }

    case 'openSessionWindow': {
      const existing = locateApp(state, (app) => app.kind === 'session' && app.sessionId === action.sessionId)
      if (existing) return focusExistingApp(state, existing)
      const title = action.title?.trim() || '会话'
      const page = targetPage(state, action.targetPageId, action.placement)
      if (!page) return state
      const app: AppInstance = {
        id: newId('app'),
        kind: 'session',
        sessionId: action.sessionId,
        title,
        ...(action.parentSessionId && action.mode
          ? { sessionParentId: action.parentSessionId, sessionMode: action.mode }
          : {}),
      }
      return createAppInPage(
        state,
        page,
        app,
        action.placement,
        action.activate !== false,
        action.autoViewport,
      )
    }

    case 'openDshTerminalWindow': {
      if (!action.sessionId) return state
      if (action.terminalId) {
        const existing = locateDshTerminalTab(state, action.sessionId, action.terminalId)
        if (existing) {
          return action.activate === false
            ? state
            : focusTerminalTab(state, existing.location, existing.tabId)
        }
      }
      const owner = sessionWorkspaceLocation(state, action.sessionId)
      let page: Page | undefined
      let placement = action.placement
      if (action.targetPageId !== undefined || placement !== undefined) {
        page = targetPage(state, action.targetPageId, placement)
      } else if (owner) {
        page = state.pages.find((candidate) => candidate.id === owner.pageId)
        placement = { targetPaneId: owner.paneId, zone: 'right' }
      } else if (action.activate === false) {
        // A background Agent launch with no owning/related workbench window
        // must never fall back to whichever workspace the user happens to see.
        return state
      } else {
        page = targetPage(state, undefined, undefined)
      }
      if (!page) return state
      const app: AppInstance = {
        id: newId('app'),
        kind: 'dsh-terminal',
        sessionId: action.sessionId,
        title: action.title?.trim() || 'DSH 终端',
        ...(action.terminalId ? { dshTerminalId: action.terminalId } : {}),
        ...(action.shellPath ? { dshShellPath: action.shellPath } : {}),
        ...(action.directory ? { directory: action.directory } : {}),
      }
      return createAppInPage(
        state,
        page,
        app,
        placement,
        action.activate !== false,
        action.autoViewport,
      )
    }

    case 'newTerminalTab':
      return addTerminalTabInState(state, action.paneId)

    case 'setActiveTerminalTab':
      return selectTerminalTabInState(state, action.paneId, action.tabId)

    case 'closeTerminalTab':
      return closeTerminalTabInState(state, action.paneId, action.tabId)

    case 'splitTerminalTab':
      return splitTerminalTabInState(state, action.paneId, action.tabId)

    case 'moveTerminalTab':
      return moveTerminalTabInState(
        state,
        action.fromPaneId,
        action.tabId,
        action.toPaneId,
        action.toIndex,
      )

    case 'mergeTerminalWindow':
      return mergeTerminalWindowsInState(state, action.sourcePaneId, action.targetPaneId)

    case 'openNativeWindow': {
      const existing = locateApp(state, (app) => app.kind === 'dsh-page' && app.panelId === action.panelId)
      if (existing) return focusExistingApp(state, existing)
      const title = action.title.trim() || 'DSH 页面'
      const page = targetPage(state, action.targetPageId, action.placement)
      if (!page) return state
      const app: AppInstance = { id: newId('app'), kind: 'dsh-page', panelId: action.panelId, title }
      return createAppInPage(
        state,
        page,
        app,
        action.placement,
        action.activate !== false,
        action.autoViewport,
      )
    }

    case 'movePane': {
      const sourcePage = pageContainingPane(state, action.paneId)
      const targetPage = state.pages.find((candidate) => candidate.id === action.targetPageId)
      if (!sourcePage || !targetPage || !sourcePage.layout) return state
      if (targetPage.id === sourcePage.id && action.targetPaneId === action.paneId) return state

      // Remove first: this also covers moving between two leaves of the same
      // workspace without ever duplicating the pane in the tree.
      const sourceLayout = removePaneNode(sourcePage.layout, action.paneId)
      const workingTargetLayout = targetPage.id === sourcePage.id ? sourceLayout : targetPage.layout
      if (workingTargetLayout === null) {
        if (targetPage.id === sourcePage.id || action.zone !== 'fill') return state
      } else if (!action.targetPaneId || action.zone === 'fill') {
        return state
      }

      let targetLayout: LayoutNode
      if (workingTargetLayout === null) {
        targetLayout = leaf(action.paneId)
      } else {
        const docked = dockPaneNode(
          workingTargetLayout,
          action.targetPaneId as string,
          action.zone as Exclude<SnapZone, 'fill'>,
          action.paneId,
          newId('split'),
        )
        if (!docked) return state
        targetLayout = docked
      }

      const pages =
        targetPage.id === sourcePage.id
          ? state.pages.map((page) => (page.id === targetPage.id ? { ...page, layout: targetLayout } : page))
          : state.pages.map((page) => {
              if (page.id === sourcePage.id) return { ...page, layout: sourceLayout }
              if (page.id === targetPage.id) return { ...page, layout: targetLayout }
              return page
            })
      return {
        ...state,
        pages,
        activePageId: targetPage.id,
        focusedPaneId: action.paneId,
        expandedPaneId: null,
      }
    }

    case 'movePaneToBlankTail': {
      const sourcePage = pageContainingPane(state, action.paneId)
      const targetPage = state.pages.find((candidate) => candidate.id === action.targetPageId)
      if (!sourcePage || !targetPage || !sourcePage.layout || !targetPage.layout) return state
      if (action.target.kind === 'pane') {
        if (action.target.id === action.paneId) return state
      } else {
        const scopeLayout = sourcePage.id === targetPage.id ? sourcePage.layout : targetPage.layout
        const targetNode = splitById(scopeLayout, action.target.id)
        if (targetNode && containsPane(targetNode, action.paneId)) return state
      }
      const sourceLayout = removePaneNode(sourcePage.layout, action.paneId)
      const workingTargetLayout =
        sourcePage.id === targetPage.id ? sourceLayout : targetPage.layout
      if (!workingTargetLayout) return state
      const inserted = insertPaneInBlankTail(
        workingTargetLayout,
        action.target,
        action.paneId,
        newId('split'),
        new Set(state.collapsedPaneIds),
      )
      if (!inserted) return state
      const pages =
        sourcePage.id === targetPage.id
          ? state.pages.map((page) =>
              page.id === targetPage.id ? { ...page, layout: inserted } : page,
            )
          : state.pages.map((page) => {
              if (page.id === sourcePage.id) return { ...page, layout: sourceLayout }
              if (page.id === targetPage.id) return { ...page, layout: inserted }
              return page
            })
      return {
        ...state,
        pages,
        activePageId: targetPage.id,
        focusedPaneId: action.paneId,
        expandedPaneId: null,
        collapsedPaneIds: state.collapsedPaneIds.filter((paneId) => paneId !== action.paneId),
      }
    }

    case 'movePaneToNewWorkspace': {
      const sourcePage = pageContainingPane(state, action.paneId)
      if (!sourcePage || !sourcePage.layout) return state
      const sourceLayout = removePaneNode(sourcePage.layout, action.paneId)
      const page: Page = {
        id: newId('page'),
        workspaceNo: state.nextWorkspaceNo,
        name: action.name?.trim().slice(0, 40) || '工作区',
        layout: leaf(action.paneId),
      }
      return {
        ...state,
        pages: [
          ...state.pages.map((candidate) =>
            candidate.id === sourcePage.id ? { ...candidate, layout: sourceLayout } : candidate,
          ),
          page,
        ],
        nextWorkspaceNo: state.nextWorkspaceNo + 1,
        activePageId: page.id,
        focusedPaneId: action.paneId,
        expandedPaneId: null,
      }
    }

    case 'renamePage': {
      const name = action.name.trim().slice(0, 40)
      if (!name) return state
      if (state.pages.find((page) => page.id === action.pageId)?.name === name) return state
      return {
        ...state,
        pages: state.pages.map((page) => (page.id === action.pageId ? { ...page, name } : page)),
      }
    }

    case 'focusPane': {
      if (!state.panes[action.paneId]) return state
      if (pageContainingPane(state, action.paneId)?.id !== state.activePageId) return state
      const clearExpanded = action.clearExpanded === true && state.expandedPaneId !== null
      if (state.focusedPaneId === action.paneId && !clearExpanded) return state
      return {
        ...state,
        focusedPaneId: action.paneId,
        ...(clearExpanded ? { expandedPaneId: null } : {}),
      }
    }

    case 'renameWindow': {
      const pane = state.panes[action.paneId]
      const app = pane ? state.apps[pane.appId] : undefined
      if (!app) return state
      const title = action.title.trim().slice(0, 40)
      const { customTitle: _previous, ...plain } = app
      const next = title ? { ...plain, customTitle: title } : plain
      return { ...state, apps: { ...state.apps, [app.id]: next } }
    }

    case 'setFilesRoot': {
      if (!action.root.startsWith('/') || action.root.includes('\0')) return state
      const pane = state.panes[action.paneId]
      const app = pane ? state.apps[pane.appId] : undefined
      if (!app || app.kind !== 'files' || app.fileRoot === action.root) return state
      const {
        filesExpandedPaths: _filesExpandedPaths,
        filesScrollTop: _filesScrollTop,
        ...remainingUi
      } = state.paneUi[action.paneId] ?? {}
      const paneUi = { ...state.paneUi }
      if (Object.keys(remainingUi).length > 0) paneUi[action.paneId] = remainingUi
      else delete paneUi[action.paneId]
      return {
        ...state,
        apps: { ...state.apps, [app.id]: { ...app, fileRoot: action.root } },
        paneUi,
      }
    }

    case 'setFilesShowHidden': {
      const pane = state.panes[action.paneId]
      const app = pane ? state.apps[pane.appId] : undefined
      if (!app || app.kind !== 'files' || app.showHidden === action.showHidden) return state
      return { ...state, apps: { ...state.apps, [app.id]: { ...app, showHidden: action.showHidden } } }
    }

    case 'setMarkdownViewMode': {
      if (action.mode !== 'edit' && action.mode !== 'source' && action.mode !== 'read') return state
      const pane = state.panes[action.paneId]
      const app = pane ? state.apps[pane.appId] : undefined
      if (!app || app.kind !== 'editor' || app.markdownViewMode === action.mode) return state
      return {
        ...state,
        apps: {
          ...state.apps,
          [app.id]: { ...app, markdownViewMode: action.mode },
        },
      }
    }

    case 'setEditorSettings': {
      if (!isValidEditorSettings(action.settings)) return state
      if (editorSettingsEqual(state.editorSettings, action.settings)) return state
      return { ...state, editorSettings: { ...action.settings } }
    }

    case 'resetEditorSettings': {
      if (editorSettingsEqual(state.editorSettings, DEFAULT_EDITOR_SETTINGS)) return state
      return { ...state, editorSettings: { ...DEFAULT_EDITOR_SETTINGS } }
    }

    case 'setWorkbenchSettings': {
      if (!isValidWorkbenchSettings(action.settings)) return state
      if (workbenchSettingsEqual(state.settings, action.settings)) return state
      return { ...state, settings: action.settings }
    }

    case 'updatePaneUi': {
      if (!state.panes[action.paneId]) return state
      const current = state.paneUi[action.paneId] ?? {}
      const next: Record<string, unknown> = { ...current }
      for (const [key, value] of Object.entries(action.patch)) {
        if (value === undefined) delete next[key]
        else next[key] = value
      }
      if (JSON.stringify(current) === JSON.stringify(next)) return state
      return {
        ...state,
        paneUi: { ...state.paneUi, [action.paneId]: next as PaneUiState },
      }
    }

    case 'setBrowserUrl': {
      const pane = state.panes[action.paneId]
      const app = pane ? state.apps[pane.appId] : undefined
      if (
        !app
        || app.kind !== 'browser'
        || app.htmlPath !== undefined
        || app.browserUrl === action.url
      ) {
        return state
      }
      if (!isSafeBrowserUrl(action.url)) return state
      return {
        ...state,
        apps: { ...state.apps, [app.id]: { ...app, browserUrl: action.url } },
      }
    }

    case 'setTerminalCwd': {
      if (!action.cwd.startsWith('/') || action.cwd.includes('\0')) return state
      const entry = findTerminalTab(state, action.tabId)
      if (!entry || entry.tab.kind !== 'terminal' || state.terminalCwds[action.tabId] === action.cwd) {
        return state
      }
      return {
        ...state,
        terminalCwds: { ...state.terminalCwds, [action.tabId]: action.cwd },
      }
    }

    case 'deletePage': {
      if (state.pages.length <= 1) return state
      const page = state.pages.find((candidate) => candidate.id === action.pageId)
      if (!page) return state
      const removedPaneIds = new Set(collectPaneIds(page.layout))
      const panes = Object.fromEntries(Object.entries(state.panes).filter(([id]) => !removedPaneIds.has(id)))
      const remainingAppIds = new Set(Object.values(panes).map((pane) => pane.appId))
      const apps = Object.fromEntries(Object.entries(state.apps).filter(([id]) => remainingAppIds.has(id)))
      const usedPaths = new Set(
        Object.values(apps)
          .filter((app) => app.kind === 'editor' && app.filePath)
          .map((app) => app.filePath as string),
      )
      const documents = Object.fromEntries(
        Object.entries(state.documents).filter(([path]) => usedPaths.has(path)),
      )
      const pages = state.pages.filter((candidate) => candidate.id !== action.pageId)
      const removedTerminalTabIds = new Set<string>()
      for (const paneId of removedPaneIds) {
        const pane = state.panes[paneId]
        const app = pane ? state.apps[pane.appId] : undefined
        if (!app) continue
        for (const tab of terminalTabsOf(app, paneId)) removedTerminalTabIds.add(tab.id)
      }
      const terminalCwds = Object.fromEntries(
        Object.entries(state.terminalCwds).filter(([key]) =>
          !removedPaneIds.has(key) && !removedTerminalTabIds.has(key),
        ),
      )
      const paneUi = Object.fromEntries(
        Object.entries(state.paneUi).filter(([paneId]) => !removedPaneIds.has(paneId)),
      )
      const activeRemoved = state.activePageId === action.pageId
      return {
        ...state,
        pages,
        panes,
        apps,
        documents,
        paneUi,
        terminalCwds,
        activePageId: activeRemoved ? pages[0].id : state.activePageId,
        collapsedPaneIds: state.collapsedPaneIds.filter((paneId) => !removedPaneIds.has(paneId)),
        focusedPaneId:
          activeRemoved || (state.focusedPaneId && removedPaneIds.has(state.focusedPaneId))
            ? null
            : state.focusedPaneId,
        expandedPaneId:
          state.expandedPaneId && removedPaneIds.has(state.expandedPaneId) ? null : state.expandedPaneId,
      }
    }

    case 'toggleExpand': {
      if (!state.panes[action.paneId] || state.collapsedPaneIds.includes(action.paneId)) return state
      return {
        ...state,
        expandedPaneId: state.expandedPaneId === action.paneId ? null : action.paneId,
        focusedPaneId: action.paneId,
      }
    }

    case 'toggleCollapsed': {
      if (!state.panes[action.paneId]) return state
      const collapsed = state.collapsedPaneIds.includes(action.paneId)
      return {
        ...state,
        collapsedPaneIds: collapsed
          ? state.collapsedPaneIds.filter((paneId) => paneId !== action.paneId)
          : [...state.collapsedPaneIds, action.paneId],
        expandedPaneId:
          !collapsed && state.expandedPaneId === action.paneId ? null : state.expandedPaneId,
        focusedPaneId: action.paneId,
      }
    }

    case 'collapseExpanded':
      return state.expandedPaneId === null ? state : { ...state, expandedPaneId: null }

    case 'splitPane':
      return splitWithNewApp(state, action.targetPaneId, action.direction, action.kind)

    case 'closePane': {
      return closePaneInState(state, action.paneId)
    }

    case 'setRatio': {
      if (!Number.isFinite(action.ratio)) return state
      let changed = false
      const pages = state.pages.map((page) => {
        if (!page.layout) return page
        const layout = updateSplitRatioInTree(page.layout, action.splitId, action.ratio)
        if (layout !== page.layout) changed = true
        return layout === page.layout ? page : { ...page, layout }
      })
      return changed ? { ...state, pages } : state
    }

    case 'openFile': {
      const pane = state.panes[action.paneId]
      const app = pane ? state.apps[pane.appId] : undefined
      if (!app || app.kind !== 'editor') return state
      if (!action.path.startsWith('/') || action.path.includes('\0')) return state
      return {
        ...state,
        apps: {
          ...state.apps,
          [app.id]: { ...app, filePath: action.path, directory: parentDirectory(action.path) },
        },
        documents: addDocumentIfNeeded(state.documents, action.path),
        collapsedPaneIds: revealCollapsedPane(state.collapsedPaneIds, action.paneId),
        focusedPaneId: action.paneId,
      }
    }

    case 'openFileSmart': {
      const page = pageContainingPane(state, action.fromPaneId)
      if (!page || !page.layout) return state
      if (isHtmlPath(action.path)) {
        return openHtmlPreviewInPage(state, page, action.fromPaneId, action.path, 'row')
      }
      if (isImagePath(action.path) || isReadonlyDocumentPath(action.path)) {
        const targetKind = isImagePath(action.path) ? 'image' : 'document'
        const target = collectPaneIds(page.layout)
          .map((paneId) => ({ paneId, pane: state.panes[paneId] }))
          .find(({ pane }) => pane && state.apps[pane.appId]?.kind === targetKind)
        if (target) {
          const opened = workbenchReducer(state, {
            type: targetKind === 'image' ? 'openImage' : 'openDocument',
            paneId: target.paneId,
            path: action.path,
          })
          return {
            ...opened,
            focusedPaneId: target.paneId,
            activePageId: page.id,
            collapsedPaneIds: revealCollapsedPane(opened.collapsedPaneIds, target.paneId),
          }
        }
        const appId = newId('app')
        const paneId = newId('pane')
        const app: AppInstance = {
          id: appId,
          kind: targetKind,
          filePath: action.path,
          directory: parentDirectory(action.path),
        }
        const pane: Pane = { id: paneId, appId }
        const layout = splitPaneNode(page.layout, action.fromPaneId, 'row', paneId, newId('split'), 0.42)
        if (!layout) return state
        return {
          ...state,
          pages: state.pages.map((candidate) => (candidate.id === page.id ? { ...candidate, layout } : candidate)),
          apps: { ...state.apps, [app.id]: app },
          panes: { ...state.panes, [pane.id]: pane },
          focusedPaneId: paneId,
        }
      }
      const target = collectPaneIds(page.layout)
        .map((paneId) => ({ paneId, pane: state.panes[paneId] }))
        .find(({ pane }) => pane && state.apps[pane.appId]?.kind === 'editor')
      if (target) {
        const opened = workbenchReducer(state, {
          type: 'openFile',
          paneId: target.paneId,
          path: action.path,
        })
        return opened === state
          ? state
          : {
              ...opened,
              focusedPaneId: target.paneId,
              collapsedPaneIds: revealCollapsedPane(opened.collapsedPaneIds, target.paneId),
            }
      }
      const appId = newId('app')
      const paneId = newId('pane')
      const app: AppInstance = {
        id: appId,
        kind: 'editor',
        filePath: action.path,
        directory: parentDirectory(action.path),
      }
      const pane: Pane = { id: paneId, appId }
      const layout = splitPaneNode(page.layout, action.fromPaneId, 'row', paneId, newId('split'), 0.42)
      if (!layout) return state
      return {
        ...state,
        pages: state.pages.map((candidate) => (candidate.id === page.id ? { ...candidate, layout } : candidate)),
        apps: { ...state.apps, [app.id]: app },
        panes: { ...state.panes, [pane.id]: pane },
        documents: addDocumentIfNeeded(state.documents, action.path),
        focusedPaneId: paneId,
      }
    }

    case 'openLinkedFile': {
      if (!action.path.startsWith('/') || action.path.includes('\0')) return state
      const page = pageContainingPane(state, action.fromPaneId)
      if (!page || !page.layout) return state
      if (isHtmlPath(action.path)) {
        return openHtmlPreviewInPage(state, page, action.fromPaneId, action.path, 'aspect')
      }
      const kind = isImagePath(action.path)
        ? 'image'
        : isReadonlyDocumentPath(action.path)
          ? 'document'
          : 'editor'
      const existing = collectPaneIds(page.layout).find((paneId) => {
        const app = state.apps[state.panes[paneId]?.appId]
        return app?.kind === kind && app.filePath === action.path
      })
      if (existing) {
        return {
          ...state,
          activePageId: page.id,
          focusedPaneId: existing,
          collapsedPaneIds: revealCollapsedPane(state.collapsedPaneIds, existing),
          expandedPaneId: null,
        }
      }
      const appId = newId('app')
      const paneId = newId('pane')
      const directory = parentDirectory(action.path)
      const app: AppInstance = kind === 'editor'
        ? { id: appId, kind, directory, filePath: action.path }
        : { id: appId, kind, directory, filePath: action.path }
      const pane: Pane = { id: paneId, appId }
      const sourceRect = collectPaneRects(page.layout).find(
        (entry) => entry.paneId === action.fromPaneId,
      )?.rect
      const direction: SplitDirection = sourceRect && sourceRect.width >= sourceRect.height * 0.9
        ? 'row'
        : 'column'
      const layout = splitPaneNode(
        page.layout,
        action.fromPaneId,
        direction,
        paneId,
        newId('split'),
        0.42,
      ) ?? layoutAcceptingNewPane(
        page.layout,
        paneId,
        new Set(state.collapsedPaneIds),
        DEFAULT_LAYOUT_VIEWPORT,
      )
      return {
        ...state,
        pages: state.pages.map((candidate) =>
          candidate.id === page.id ? { ...candidate, layout } : candidate,
        ),
        apps: { ...state.apps, [app.id]: app },
        panes: { ...state.panes, [pane.id]: pane },
        documents: kind === 'editor'
          ? addDocumentIfNeeded(state.documents, action.path)
          : state.documents,
        activePageId: page.id,
        focusedPaneId: paneId,
        expandedPaneId: null,
      }
    }

    case 'openFileSource': {
      if (!action.path.startsWith('/') || action.path.includes('\0')) return state
      const page = pageContainingPane(state, action.fromPaneId)
      if (!page || !page.layout) return state
      return openEditableSourceInPage(state, page, action.fromPaneId, action.path)
    }

    case 'openImage': {
      if (!action.path.startsWith('/') || action.path.includes('\0')) return state
      const pane = state.panes[action.paneId]
      const app = pane ? state.apps[pane.appId] : undefined
      if (!app || app.kind !== 'image') return state
      const directory = parentDirectory(action.path)
      if (app.filePath === action.path && app.directory === directory) return state
      return {
        ...state,
        apps: {
          ...state.apps,
          [app.id]: { ...app, filePath: action.path, directory },
        },
        collapsedPaneIds: revealCollapsedPane(state.collapsedPaneIds, action.paneId),
        focusedPaneId: action.paneId,
      }
    }

    case 'openDocument': {
      if (!action.path.startsWith('/') || action.path.includes('\0')) return state
      if (!isReadonlyDocumentPath(action.path)) return state
      const pane = state.panes[action.paneId]
      const app = pane ? state.apps[pane.appId] : undefined
      if (!app || app.kind !== 'document') return state
      const directory = parentDirectory(action.path)
      if (app.filePath === action.path && app.directory === directory) return state
      return {
        ...state,
        apps: {
          ...state.apps,
          [app.id]: { ...app, filePath: action.path, directory },
        },
        collapsedPaneIds: revealCollapsedPane(state.collapsedPaneIds, action.paneId),
        focusedPaneId: action.paneId,
      }
    }

    case 'docLoaded': {
      const document = state.documents[action.path]
      if (!document) return state
      return {
        ...state,
        documents: {
          ...state.documents,
          [action.path]: {
            ...document,
            content: action.content,
            savedContent: action.content,
            status: 'ready',
            error: undefined,
          },
        },
      }
    }

    case 'docLoadError': {
      const document = state.documents[action.path]
      if (!document) return state
      return {
        ...state,
        documents: {
          ...state.documents,
          [action.path]: { ...document, status: 'error', error: action.error },
        },
      }
    }

    case 'docRetry': {
      const document = state.documents[action.path]
      if (!document) return state
      return {
        ...state,
        documents: {
          ...state.documents,
          [action.path]: { ...document, status: 'loading', error: undefined },
        },
      }
    }

    case 'docChange': {
      const document = state.documents[action.path]
      if (!document || document.status !== 'ready') return state
      if (document.content === action.content) return state
      return {
        ...state,
        documents: {
          ...state.documents,
          [action.path]: { ...document, content: action.content },
        },
      }
    }

    case 'docSaved': {
      const document = state.documents[action.path]
      if (!document) return state
      return {
        ...state,
        documents: {
          ...state.documents,
          [action.path]: {
            ...document,
            savedContent: action.savedContent,
            lastSavedAt: action.savedAt,
            error: undefined,
          },
        },
      }
    }

    case 'docRefresh': {
      const document = state.documents[action.path]
      if (!document || document.status !== 'ready') return state
      if (document.content !== document.savedContent) return state
      if (document.content === action.content) return state
      return {
        ...state,
        documents: {
          ...state.documents,
          [action.path]: { ...document, content: action.content, savedContent: action.content },
        },
      }
    }

    case 'applyFileMutation':
      return applyFileMutation(state, action.moved ?? [], action.removed ?? [])

    default:
      return state
  }
}

export function toPersistedState(state: WorkbenchState): PersistedWorkbenchState {
  const {
    expandedPaneId: _expandedPaneId,
    collapsedPaneIds: _collapsedPaneIds,
    focusedPaneId: _focusedPaneId,
    pageFocusMemory: _pageFocusMemory,
    terminalCwds: _terminalCwds,
    ...persisted
  } = state
  return persisted
}

export function fromPersistedState(persisted: PersistedWorkbenchState): WorkbenchState {
  return {
    ...persisted,
    expandedPaneId: null,
    collapsedPaneIds: [],
    focusedPaneId: null,
    pageFocusMemory: {},
    terminalCwds: {},
  }
}

export { isValidPersistedState, migratePersistedState } from '../../../shared/validateState'

export function paneCount(page: Page): number {
  return collectPaneIds(page.layout).length
}

export function firstPaneOfPage(page: Page): string | null {
  return page.layout ? firstPaneId(page.layout) : null
}
