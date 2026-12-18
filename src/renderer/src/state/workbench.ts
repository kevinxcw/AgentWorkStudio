import {
  SCHEMA_VERSION,
  type AppInstance,
  type AppKind,
  type DshState,
  type DocumentState,
  type LayoutNode,
  type WorkPage,
  type Pane,
  type PersistedWorkbenchState,
  type SplitDirection,
  type WorkWindow,
  type WorkbenchState,
} from '../../../shared/types'
import { newId } from './ids'
import {
  collectPaneIds,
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

function makePane(store: Store, kind: AppKind, filePath?: string): string {
  const appId = newId('app')
  const paneId = newId('pane')
  store.apps[appId] = { id: appId, kind, ...(filePath ? { filePath } : {}) }
  store.panes[paneId] = { id: paneId, appId }
  return paneId
}

/**
 * Seed layout. Each page owns its pane arrangement, while files, document
 * buffers, DSH session selection and the workspace root live once at the
 * WorkbenchState level and are shared by every page.
 */
export function createInitialState(
  workspaceRoot: string | null,
  dsh: Partial<Pick<DshState, 'url' | 'sessionId' | 'source' | 'autoStart'>> = {},
): WorkbenchState {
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
  const home: WorkWindow = { id: 'home', kind: 'home', title: '主页', targetId: 'home' }

  return {
    schemaVersion: SCHEMA_VERSION,
    workspaceRoot,
    pages,
    activePageId: pages[0].id,
    ...store,
    documents: {},
    dsh: {
      url: dsh.url ?? null,
      sessionId: dsh.sessionId ?? null,
      source: dsh.source ?? (dsh.url ? 'manual' : null),
      autoStart: dsh.autoStart ?? true,
    },
    expandedPaneId: null,
    windows: [home],
    activeWindowId: home.id,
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

function trimOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  return trimmed ? trimmed : null
}

function replacePage(state: WorkbenchState, page: Page): WorkbenchState {
  return { ...state, pages: state.pages.map((candidate) => (candidate.id === page.id ? page : candidate)) }
}

export type WorkbenchAction =
  | { type: 'hydrate'; state: WorkbenchState }
  | { type: 'setActivePage'; pageId: string }
  | { type: 'addPage' }
  | { type: 'renamePage'; pageId: string; name: string }
  | { type: 'deletePage'; pageId: string }
  | { type: 'toggleExpand'; paneId: string }
  | { type: 'collapseExpanded' }
  | {
      type: 'splitPane'
      targetPaneId: string
      direction: SplitDirection
      kind: AppKind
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
  | { type: 'setDshUrl'; url: string | null; source?: DshState['source']; preserveSession?: boolean }
  | { type: 'setDshAutoStart'; enabled: boolean }
  | { type: 'setDshSession'; sessionId: string | null }
  | { type: 'openSessionWindow'; sessionId: string; title: string }
  | { type: 'openPluginWindow'; name: string; title: string }
  | { type: 'openSkillWindow'; name: string; title: string }
  | { type: 'setActiveWindow'; windowId: string }
  | { type: 'closeWindow'; windowId: string }

function splitWithNewApp(
  state: WorkbenchState,
  targetPaneId: string,
  direction: SplitDirection,
  kind: AppKind,
  filePath?: string,
): WorkbenchState {
  const page = pageContainingPane(state, targetPaneId)
  if (!page) return state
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

    case 'addPage': {
      const store: Store = {
        panes: { ...state.panes },
        apps: { ...state.apps },
      }
      const paneId = makePane(store, 'files')
      const page: Page = {
        id: newId('page'),
        name: `页面 ${state.pages.length + 1}`,
        layout: leaf(paneId),
      }
      return { ...state, ...store, pages: [...state.pages, page], activePageId: page.id, expandedPaneId: null }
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
      if (collectPaneIds(page.layout).length <= 1) return state
      const layout = removePaneNode(page.layout, action.paneId)
      if (!layout) return state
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
      if (!page) return state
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

    case 'setDshUrl': {
      const url = trimOrNull(action.url)
      const source = url ? (action.source ?? 'manual') : null
      const previousSource = state.dsh.source ?? (state.dsh.url ? 'manual' : null)
      if (url === state.dsh.url && source === previousSource) return state
      return {
        ...state,
        dsh: {
          ...state.dsh,
          sessionId:
            url === state.dsh.url || (action.preserveSession && url !== null)
              ? state.dsh.sessionId
              : null,
          url,
          source,
        },
      }
    }

    case 'setDshAutoStart': {
      const current = state.dsh.autoStart !== false
      if (current === action.enabled) return state
      return { ...state, dsh: { ...state.dsh, autoStart: action.enabled } }
    }

    case 'setDshSession': {
      if (action.sessionId === state.dsh.sessionId) return state
      return { ...state, dsh: { ...state.dsh, sessionId: action.sessionId } }
    }

    case 'openSessionWindow':
    case 'openPluginWindow':
    case 'openSkillWindow': {
      const kind =
        action.type === 'openSessionWindow'
          ? 'session'
          : action.type === 'openPluginWindow'
            ? 'plugin'
            : 'skill'
      const targetId =
        action.type === 'openSessionWindow'
          ? action.sessionId
          : action.type === 'openPluginWindow'
            ? action.name
            : action.name
      const title =
        action.type === 'openSessionWindow'
          ? action.title
          : action.type === 'openPluginWindow'
            ? action.title
            : `/${action.name}`
      const existing = state.windows.find((item) => item.kind === kind && item.targetId === targetId)
      if (existing) {
        return state.activeWindowId === existing.id ? state : { ...state, activeWindowId: existing.id }
      }
      const created: WorkWindow = { id: newId('window'), kind, title, targetId }
      return {
        ...state,
        windows: [...state.windows, created],
        activeWindowId: created.id,
      }
    }

    case 'setActiveWindow': {
      if (action.windowId === state.activeWindowId) return state
      if (!state.windows.some((item) => item.id === action.windowId)) return state
      return { ...state, activeWindowId: action.windowId, expandedPaneId: null }
    }

    case 'closeWindow': {
      const index = state.windows.findIndex((item) => item.id === action.windowId)
      if (index < 0 || state.windows[index].kind === 'home') return state
      const windows = state.windows.filter((item) => item.id !== action.windowId)
      const nextActive =
        state.activeWindowId === action.windowId
          ? windows[Math.max(0, index - 1)]?.id ?? windows[0].id
          : state.activeWindowId
      return { ...state, windows, activeWindowId: nextActive }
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
  const url = persisted.dsh.url ?? null
  const source =
    persisted.dsh.source === 'managed'
      ? 'managed'
      : persisted.dsh.source === 'manual'
        ? 'manual'
        : url
          ? 'manual'
          : null
  const home: WorkWindow = { id: 'home', kind: 'home', title: '主页', targetId: 'home' }
  const sourceWindows = Array.isArray(persisted.windows) ? persisted.windows : []
  const windows = sourceWindows.some((item) => item.kind === 'home') ? sourceWindows : [home, ...sourceWindows]
  const activeWindowId =
    typeof persisted.activeWindowId === 'string' && windows.some((item) => item.id === persisted.activeWindowId)
      ? persisted.activeWindowId
      : home.id
  return {
    ...persisted,
    windows,
    activeWindowId,
    expandedPaneId: null,
    dsh: {
      url,
      sessionId: persisted.dsh.sessionId ?? null,
      source,
      autoStart: persisted.dsh.autoStart !== false,
    },
  }
}

export function isValidPersistedState(value: unknown): value is PersistedWorkbenchState {
  if (!value || typeof value !== 'object') return false
  const state = value as Partial<PersistedWorkbenchState>
  return (
    state.schemaVersion === SCHEMA_VERSION &&
    Array.isArray(state.pages) &&
    state.pages.length > 0 &&
    typeof state.activePageId === 'string' &&
    !!state.panes &&
    !!state.apps &&
    !!state.documents &&
    !!state.dsh &&
    (!state.windows || (Array.isArray(state.windows) && state.windows.every((item) => item && typeof item.id === 'string' && typeof item.kind === 'string' && typeof item.targetId === 'string' && typeof item.title === 'string'))) &&
    state.pages.some((page) => page.id === state.activePageId && collectPaneIds(page?.layout).length > 0)
  )
}

export function paneCount(page: Page): number {
  return collectPaneIds(page.layout).length
}

export function firstPaneOfPage(page: Page): string {
  return firstPaneId(page.layout)
}
