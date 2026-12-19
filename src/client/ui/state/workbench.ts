import {
  SCHEMA_VERSION,
  type AppInstance,
  type DocumentState,
  type LayoutNode,
  type LocalAppKind,
  type WorkPage,
  type Pane,
  type PersistedWorkbenchState,
  type SnapZone,
  type SplitDirection,
  type WorkbenchState,
} from '../../../shared/types'
import { newId } from './ids'
import {
  chooseInsertionSlot,
  collectPaneIds,
  dockPaneNode,
  firstPaneId,
  removePaneNode,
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

function makePane(store: Store, kind: LocalAppKind, filePath?: string): string {
  const appId = newId('app')
  const paneId = newId('pane')
  store.apps[appId] = { id: appId, kind, ...(filePath ? { filePath } : {}) }
  store.panes[paneId] = { id: paneId, appId }
  return paneId
}

/**
 * Seed layout. Each page owns its pane arrangement, while files, document
 * buffers and the user-level root live once at the WorkbenchState level and
 * are shared by every page.
 */
export function createInitialState(workspaceRoot: string): WorkbenchState {
  const store: Store = { panes: {}, apps: {} }
  const pages: Page[] = []

  const homeFiles = makePane(store, 'files')
  const homeEditor = makePane(store, 'editor')
  const homeTerminal = makePane(store, 'terminal')
  pages.push({
    id: newId('page'),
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
    activePageId: pages[0].id,
    ...store,
    documents: {},
    expandedPaneId: null,
  }
}

export function isDocumentDirty(document: DocumentState): boolean {
  return document.status === 'ready' && document.content !== document.savedContent
}

export function baseName(path: string): string {
  const bits = path.replace(/\/+$/, '').split('/')
  return bits[bits.length - 1] || path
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
  | { type: 'setModeEnabled'; enabled: boolean }
  | { type: 'addPage' }
  | { type: 'addLocalWindow'; kind: LocalAppKind; pageId?: string }
  | { type: 'openSessionWindow'; sessionId: string; title?: string }
  | { type: 'openNativeWindow'; panelId: string; title: string }
  | {
      type: 'movePane'
      paneId: string
      targetPageId: string
      targetPaneId: string | null
      zone: SnapZone
    }
  | { type: 'movePaneToNewWorkspace'; paneId: string; name?: string }
  | { type: 'renamePage'; pageId: string; name: string }
  | { type: 'deletePage'; pageId: string }
  | { type: 'toggleExpand'; paneId: string }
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
  | { type: 'docLoaded'; path: string; content: string }
  | { type: 'docLoadError'; path: string; error: string }
  | { type: 'docRetry'; path: string }
  | { type: 'docChange'; path: string; content: string }
  | { type: 'docSaved'; path: string; savedContent: string; savedAt: number }
  | { type: 'docRefresh'; path: string; content: string }

function splitWithNewApp(
  state: WorkbenchState,
  targetPaneId: string,
  direction: SplitDirection,
  kind: LocalAppKind,
  filePath?: string,
): WorkbenchState {
  const page = pageContainingPane(state, targetPaneId)
  if (!page || !page.layout) return state
  const appId = newId('app')
  const paneId = newId('pane')
  const app: AppInstance = { id: appId, kind, ...(filePath ? { filePath } : {}) }
  const pane: Pane = { id: paneId, appId }
  const layout = splitPaneNode(page.layout, targetPaneId, direction, paneId, newId('split'))
  if (!layout) return state
  return {
    ...replacePage(state, { ...page, layout }),
    apps: { ...state.apps, [app.id]: app },
    panes: { ...state.panes, [pane.id]: pane },
    documents: filePath ? addDocumentIfNeeded(state.documents, filePath) : state.documents,
  }
}

interface AppLocation {
  page: Page
  paneId: string
  app: AppInstance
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

function layoutAcceptingNewPane(layout: LayoutNode | null, paneId: string): LayoutNode {
  if (!layout) return leaf(paneId)
  const choice = chooseInsertionSlot(layout)
  if (!choice) return leaf(paneId)
  return dockPaneNode(layout, choice.targetPaneId, choice.zone, paneId, newId('split')) ?? leaf(paneId)
}

/**
 * Open a new window as a tiled sibling in the supplied workspace. Empty
 * workspaces are filled; otherwise the geometric placement heuristic chooses
 * one of the existing windows and splits it on a comfortable edge.
 */
function insertNewApp(state: WorkbenchState, page: Page, app: AppInstance): WorkbenchState {
  const paneId = newId('pane')
  const pane: Pane = { id: paneId, appId: app.id }
  const layout = layoutAcceptingNewPane(page.layout, paneId)
  return {
    ...state,
    pages: state.pages.map((candidate) => (candidate.id === page.id ? { ...candidate, layout } : candidate)),
    panes: { ...state.panes, [pane.id]: pane },
    apps: { ...state.apps, [app.id]: app },
    activePageId: page.id,
    expandedPaneId: null,
  }
}

function focusPage(state: WorkbenchState, pageId: string): WorkbenchState {
  if (state.activePageId === pageId) return state
  return { ...state, activePageId: pageId, expandedPaneId: null }
}

/**
 * Pure state transition for the whole workbench. Async work (disk reads, PTY
 * startup) lives in components and reports back with small success/error
 * actions; this function only computes deterministic next states.
 */
export function workbenchReducer(state: WorkbenchState, action: WorkbenchAction): WorkbenchState {
  switch (action.type) {
    case 'hydrate':
      return action.state

    case 'setActivePage': {
      if (action.pageId === state.activePageId) return state
      if (!state.pages.some((page) => page.id === action.pageId)) return state
      return { ...state, activePageId: action.pageId, expandedPaneId: null }
    }

    case 'setModeEnabled':
      return state.modeEnabled === action.enabled ? state : { ...state, modeEnabled: action.enabled }

    case 'addPage': {
      const page: Page = {
        id: newId('page'),
        name: `工作区 ${state.pages.length + 1}`,
        layout: null,
      }
      return { ...state, pages: [...state.pages, page], activePageId: page.id, expandedPaneId: null }
    }

    case 'addLocalWindow': {
      const page = action.pageId
        ? state.pages.find((candidate) => candidate.id === action.pageId)
        : state.pages.find((candidate) => candidate.id === state.activePageId)
      if (!page || !['files', 'editor', 'terminal'].includes(action.kind)) return state
      const app: AppInstance = { id: newId('app'), kind: action.kind }
      return insertNewApp(state, page, app)
    }

    case 'openSessionWindow': {
      const existing = locateApp(state, (app) => app.kind === 'session' && app.sessionId === action.sessionId)
      if (existing) {
        return focusPage(state, existing.page.id)
      }
      const title = action.title?.trim() || '会话'
      const page = state.pages.find((candidate) => candidate.id === state.activePageId) ?? state.pages[0]
      const app: AppInstance = { id: newId('app'), kind: 'session', sessionId: action.sessionId, title }
      return insertNewApp(state, page, app)
    }

    case 'openNativeWindow': {
      const existing = locateApp(state, (app) => app.kind === 'dsh-page' && app.panelId === action.panelId)
      if (existing) {
        return focusPage(state, existing.page.id)
      }
      const title = action.title.trim() || 'DSH 页面'
      const page = state.pages.find((candidate) => candidate.id === state.activePageId) ?? state.pages[0]
      const app: AppInstance = { id: newId('app'), kind: 'dsh-page', panelId: action.panelId, title }
      return insertNewApp(state, page, app)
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
      return { ...state, pages, activePageId: targetPage.id, expandedPaneId: null }
    }

    case 'movePaneToNewWorkspace': {
      const sourcePage = pageContainingPane(state, action.paneId)
      if (!sourcePage || !sourcePage.layout) return state
      const sourceLayout = removePaneNode(sourcePage.layout, action.paneId)
      const page: Page = {
        id: newId('page'),
        name: action.name?.trim().slice(0, 40) || `工作区 ${state.pages.length + 1}`,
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
        activePageId: page.id,
        expandedPaneId: null,
      }
    }

    case 'renamePage': {
      const name = action.name.trim().slice(0, 40)
      if (!name) return state
      return {
        ...state,
        pages: state.pages.map((page) => (page.id === action.pageId ? { ...page, name } : page)),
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
      return {
        ...state,
        pages,
        panes,
        apps,
        documents,
        activePageId: state.activePageId === action.pageId ? pages[0].id : state.activePageId,
        expandedPaneId:
          state.expandedPaneId && removedPaneIds.has(state.expandedPaneId) ? null : state.expandedPaneId,
      }
    }

    case 'toggleExpand': {
      if (!state.panes[action.paneId]) return state
      return {
        ...state,
        expandedPaneId: state.expandedPaneId === action.paneId ? null : action.paneId,
      }
    }

    case 'collapseExpanded':
      return state.expandedPaneId === null ? state : { ...state, expandedPaneId: null }

    case 'splitPane':
      return splitWithNewApp(state, action.targetPaneId, action.direction, action.kind)

    case 'closePane': {
      const page = pageContainingPane(state, action.paneId)
      const pane = state.panes[action.paneId]
      if (!page || !pane) return state
      if (!page.layout) return state
      const layout = removePaneNode(page.layout, action.paneId)
      const panes = { ...state.panes }
      delete panes[action.paneId]
      const apps = { ...state.apps }
      delete apps[pane.appId]
      const stillUsedPaths = new Set(
        Object.values(apps)
          .filter((app) => app.kind === 'editor' && app.filePath)
          .map((app) => app.filePath as string),
      )
      const documents = Object.fromEntries(
        Object.entries(state.documents).filter(([path]) => stillUsedPaths.has(path)),
      )
      return {
        ...state,
        ...replacePage(state, { ...page, layout }),
        panes,
        apps,
        documents,
        expandedPaneId: state.expandedPaneId === action.paneId ? null : state.expandedPaneId,
      }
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
      return {
        ...state,
        apps: { ...state.apps, [app.id]: { ...app, filePath: action.path } },
        documents: addDocumentIfNeeded(state.documents, action.path),
      }
    }

    case 'openFileSmart': {
      const page = pageContainingPane(state, action.fromPaneId)
      if (!page || !page.layout) return state
      const target = collectPaneIds(page.layout)
        .map((paneId) => ({ paneId, pane: state.panes[paneId] }))
        .find(({ pane }) => pane && state.apps[pane.appId]?.kind === 'editor')
      if (target) {
        return workbenchReducer(state, {
          type: 'openFile',
          paneId: target.paneId,
          path: action.path,
        })
      }
      const appId = newId('app')
      const paneId = newId('pane')
      const app: AppInstance = { id: appId, kind: 'editor', filePath: action.path }
      const pane: Pane = { id: paneId, appId }
      const layout = splitPaneNode(page.layout, action.fromPaneId, 'row', paneId, newId('split'), 0.42)
      if (!layout) return state
      return {
        ...state,
        pages: state.pages.map((candidate) => (candidate.id === page.id ? { ...candidate, layout } : candidate)),
        apps: { ...state.apps, [app.id]: app },
        panes: { ...state.panes, [pane.id]: pane },
        documents: addDocumentIfNeeded(state.documents, action.path),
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

    default:
      return state
  }
}

export function toPersistedState(state: WorkbenchState): PersistedWorkbenchState {
  const { expandedPaneId: _expandedPaneId, ...persisted } = state
  return persisted
}

export function fromPersistedState(persisted: PersistedWorkbenchState): WorkbenchState {
  return { ...persisted, expandedPaneId: null }
}

export { isValidPersistedState, migratePersistedState } from '../../../shared/validateState'

export function paneCount(page: Page): number {
  return collectPaneIds(page.layout).length
}

export function firstPaneOfPage(page: Page): string | null {
  return page.layout ? firstPaneId(page.layout) : null
}
