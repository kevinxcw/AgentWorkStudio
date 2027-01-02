import type { WindowPlacement, WorkbenchState } from '../shared/types'
import { errorMessage, workbenchApi } from './api'
import { createServiceContext } from './services'
import { PANEL_KEY } from './constants'
import { normalizeAbsolutePath } from '../shared/paths'
import { collectPaneIds, largestPaneId } from './ui/state/layout'
import type { LayoutViewportSize } from './ui/state/layout'
import { disposeAllPaneRuntimes, disposePaneRuntimes } from './ui/runtime/paneRuntimeRegistry'
import { subscribeLocalTerminalExit } from './ui/runtime/localTerminalRuntime'
import { findTerminalTab, listTerminalTabs } from '../shared/terminalTabs'
import {
  createInitialState,
  fromPersistedState,
  isDocumentDirty,
  migratePersistedState,
  sessionWorkspaceLocation,
  toPersistedState,
  workbenchReducer,
  type WorkbenchAction,
} from './ui/state/workbench'

/** A DSH main page captured at its real slot render and reusable in a window. */
export interface NativeViewCapture {
  component: (props: any) => any
  props: Record<string, any>
}

export interface NativePageChoice {
  panelId: string
  title: string
}

interface ControllerSnapshot {
  revision: number
  booting: boolean
  state: WorkbenchState | null
  home: string | null
  bootError: string | null
  saveError: string | null
  saving: boolean
}

interface HeldSession {
  sessionId: string
  reference: any
}

interface ViewedSessionTarget {
  /** Stable Session identity used to compare with DSH's mainView row. */
  sessionId: string
  /** Public `uiWorkspace.openSession` target, including subagent routes. */
  target: any
}

/** Capabilities the sidebar bridge lends to the controller-owned workbench. */
export interface WorkbenchSidebarBridge {
  viewForDshTerminal(app: any, tabId: string): any
  closeDshTerminal(app: any, tabId: string): void
  refresh(): void
}

const PANEL_TITLES: Record<string, string> = {
  plugins: '插件',
  schedules: '自动化任务',
  'split-view': '分屏视图',
  'pa-agents': 'Agents',
  'forge-review': '代码评审',
}

/**
 * Owns the global workbench mode, the window layout, and the live DSH view
 * handles. It is deliberately outside React so the sidebar switch and the
 * navigation bridge can change modes even when the workbench panel is not
 * mounted.
 */
export class WorkbenchController {
  private snapshot: ControllerSnapshot = {
    revision: 0,
    booting: true,
    state: null,
    home: null,
    bootError: null,
    saveError: null,
    saving: false,
  }
  private listeners = new Set<() => void>()
  private referenceListeners = new Set<() => void>()
  private captures = new Map<string, NativeViewCapture>()
  private sessionReferences = new Map<string, HeldSession>()
  private saveTimer: ReturnType<typeof setTimeout> | undefined
  private saveSequence = 0
  private started = false
  private disposed = false
  private lastNormalPanelId: string | null = null
  private pendingNativeOpen: {
    panelId: string
    placement: WindowPlacement | undefined
    targetPageId: string | undefined
  } | null = null
  private pendingNativeTimer: ReturnType<typeof setTimeout> | undefined
  private sidebarBridge: WorkbenchSidebarBridge | undefined
  private unsubscribeSessionList: (() => void) | undefined
  private unsubscribeLocalTerminalExit: (() => void) | undefined
  private readonly sessionRetainWarnings = new Set<string>()
  private sessionSyncScheduled = false
  private viewedSessionSyncScheduled = false
  private lastViewedSession: ViewedSessionTarget | undefined
  private readonly viewedSessionWarnings = new Set<string>()

  private readonly ctx: any

  constructor(ctx: any) {
    this.ctx = createServiceContext(ctx)
  }

  getSnapshot = (): ControllerSnapshot => this.snapshot

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Tiny side-channel for Session windows waiting for a retained reference. */
  subscribeSessionReference = (listener: () => void): (() => void) => {
    this.referenceListeners.add(listener)
    return () => this.referenceListeners.delete(listener)
  }

  isEnabled = (): boolean => this.snapshot.state?.modeEnabled === true

  start(): void {
    if (this.started || this.disposed) return
    this.started = true
    this.unsubscribeLocalTerminalExit = subscribeLocalTerminalExit(({ tabId }) => {
      this.closeExitedTerminalTab(tabId)
    })
    this.unsubscribeSessionList = this.ctx.sessions?.list?.subscribe?.(() => {
      this.rememberCurrentViewedSession()
      this.scheduleSessionSync()
    })
    void this.boot()
  }

  retryBoot(): void {
    if (this.disposed) return
    this.patch({ booting: true, bootError: null })
    void this.boot()
  }

  dispatch = (action: WorkbenchAction): void => {
    const current = this.snapshot.state
    if (!current) return
    const next = workbenchReducer(current, this.withAutoViewport(action))
    if (next !== current) this.commit(next)
  }

  private withAutoViewport(action: WorkbenchAction): WorkbenchAction {
    if ('autoViewport' in action && action.autoViewport !== undefined) return action
    if (action.type === 'addLocalWindow') {
      const viewport = this.measureCanvas()
      return viewport ? { ...action, autoViewport: viewport } : action
    }
    if (
      (action.type === 'createWindow'
        || action.type === 'openSessionWindow'
        || action.type === 'openNativeWindow'
        || action.type === 'openDshTerminalWindow')
      && action.placement === undefined
    ) {
      const viewport = this.measureCanvas()
      return viewport ? { ...action, autoViewport: viewport } : action
    }
    return action
  }

  /** Read only on window creation; never part of the layout hot path. */
  private measureCanvas(): LayoutViewportSize | undefined {
    if (typeof document === 'undefined') return undefined
    const canvas = document.querySelector<HTMLElement>('.aws-root .home-pages')
    if (!canvas) return undefined
    const rect = canvas.getBoundingClientRect()
    if (!(rect.width > 0) || !(rect.height > 0)) return undefined
    return { width: rect.width, height: rect.height }
  }

  captureNative(panelId: string, component: (props: any) => any, props: Record<string, any>): void {
    this.captures.set(panelId, { component, props })
  }

  getNativeCapture(panelId: string | undefined): NativeViewCapture | undefined {
    return panelId === undefined ? undefined : this.captures.get(panelId)
  }

  getSessionReference(appId: string): any | undefined {
    return this.sessionReferences.get(appId)?.reference
  }

  /**
   * Mirror workbench focus into DSH's own mainView selection. Only a visible
   * Session window in the active workspace counts as viewed; other panes
   * release the hidden mainView so DSH stops read acknowledgements.
   */
  private scheduleViewedSessionSync(): void {
    if (this.viewedSessionSyncScheduled || this.disposed) return
    this.viewedSessionSyncScheduled = true
    queueMicrotask(() => {
      this.viewedSessionSyncScheduled = false
      this.syncViewedSession()
    })
  }

  private rememberCurrentViewedSession(): void {
    const current = this.currentSessionId()
    if (!current || this.lastViewedSession?.sessionId === current) return
    this.lastViewedSession = { sessionId: current, target: current }
  }

  private focusedSessionTarget(state: WorkbenchState): ViewedSessionTarget | null {
    if (!state.modeEnabled || !state.focusedPaneId) return null
    if (state.collapsedPaneIds.includes(state.focusedPaneId)) return null
    if (state.expandedPaneId !== null && state.expandedPaneId !== state.focusedPaneId) return null
    const page = state.pages.find((candidate) => candidate.id === state.activePageId)
    if (!page?.layout || !collectPaneIds(page.layout).includes(state.focusedPaneId)) return null
    const pane = state.panes[state.focusedPaneId]
    const app = pane ? state.apps[pane.appId] : undefined
    if (app?.kind !== 'session' || !app.sessionId) return null
    const target = app.sessionParentId && app.sessionMode
      ? {
          parentSessionId: app.sessionParentId,
          childSessionId: app.sessionId,
          mode: app.sessionMode,
        }
      : app.sessionId
    return { sessionId: app.sessionId, target }
  }

  private syncViewedSession(): void {
    if (this.disposed) return
    const state = this.snapshot.state
    if (!state) return
    this.rememberCurrentViewedSession()
    if (!state.modeEnabled) return
    const current = this.currentSessionId()
    const desired = this.focusedSessionTarget(state)
    if (desired) {
      if (current === desired.sessionId) {
        // Preserve the exact route (including a subagent address) for restore.
        this.lastViewedSession = desired
        return
      }
      // A DSH-native sidebar action (New Session, or selecting another row)
      // retains its own target before revealing it. That selection is user
      // intent for the bridge to capture into a workbench window; forcing the
      // previously focused window back here would both hide the newly created
      // Session and supersede rc.5's pending navigation. Only workbench commits
      // and startup request focus mirroring; list publication is not a focus change.
      this.selectViewedSession(desired)
      return
    }
    if (current !== null) this.releaseViewedSession()
  }

  private selectViewedSession(desired: ViewedSessionTarget): void {
    const uiWorkspace = this.ctx.uiWorkspace
    if (typeof uiWorkspace?.openSession !== 'function') return
    try {
      uiWorkspace.openSession(desired.target)
      this.lastViewedSession = desired
      // Native reveal selects Conversation; workbench remains the visible main.
      this.ctx.layout.selectPanel(PANEL_KEY)
    } catch (error) {
      this.warnViewedSessionOnce('select', 'could not mirror the focused Session', error)
      this.ctx.layout.selectPanel(PANEL_KEY)
    }
  }

  /**
   * DSH rc.4 has no public clear operation: `clearMain` is the native
   * uiWorkspace operation used by its own clear/draft paths. Feature-detect it
   * and never guess another release path if a future DSH renames/removes it.
   */
  private releaseViewedSession(): void {
    const uiWorkspace = this.ctx.uiWorkspace
    const clearMain = uiWorkspace?.clearMain
    if (typeof clearMain !== 'function') {
      this.warnViewedSessionOnce(
        'clear',
        'DSH uiWorkspace.clearMain is unavailable; the focused window cannot stop read acknowledgement',
      )
      return
    }
    try {
      clearMain.call(uiWorkspace)
      // clearMain selects Conversation too; keep the workbench main visible.
      this.ctx.layout.selectPanel(PANEL_KEY)
    } catch (error) {
      this.warnViewedSessionOnce('clear', 'could not release the hidden mainView', error)
    }
  }

  /** Return native UI to a real selected Session when workbench hands control back. */
  private restoreNativeMainView(panel: string | null): void {
    const current = this.currentSessionId()
    if (current) {
      this.rememberCurrentViewedSession()
      return
    }
    const saved = this.lastViewedSession
    const uiWorkspace = this.ctx.uiWorkspace
    if (!saved || !this.ctx.sessions?.list?.getSnapshot?.().byId?.[saved.sessionId]
      || typeof uiWorkspace?.openSession !== 'function') return
    try {
      uiWorkspace.openSession(saved.target)
      this.ctx.layout.selectPanel(panel)
    } catch (error) {
      this.warnViewedSessionOnce('restore', 'could not restore the native mainView', error)
    }
  }

  private warnViewedSessionOnce(key: string, message: string, error?: unknown): void {
    if (this.viewedSessionWarnings.has(key)) return
    this.viewedSessionWarnings.add(key)
    console.warn(
      `[agent-work-studio] ${message}:`,
      error instanceof Error ? error.message : error ?? key,
    )
  }

  setSidebarBridge(bridge: WorkbenchSidebarBridge | undefined): void {
    this.sidebarBridge = bridge
  }

  /** Resolve (and lazily create) the DSH persistent-terminal model for a tab. */
  getDshTerminalView(app: any, tabId: string): any {
    return this.sidebarBridge?.viewForDshTerminal(app, tabId)
  }

  /** Recompute DSH terminal window holds after a view creates its content binding. */
  refreshSidebarBridge(): void {
    this.sidebarBridge?.refresh()
  }

  /** Best source pane for a sidebar-initiated window open. */
  anchorPaneForSession(sessionId?: string): string | undefined {
    const state = this.snapshot.state
    if (!state) return undefined
    if (sessionId) {
      const owner = sessionWorkspaceLocation(state, sessionId)
      if (owner) return owner.paneId
    }
    const focused = state.focusedPaneId
    const focusedApp = focused && state.panes[focused] ? state.apps[state.panes[focused]!.appId] : undefined
    if (
      focused
      && (focusedApp?.kind === 'session' || focusedApp?.kind === 'dsh-terminal')
      && (!sessionId || focusedApp.sessionId === sessionId)
    ) {
      return focused
    }
    const active = state.pages.find((page) => page.id === state.activePageId) ?? state.pages[0]
    if (sessionId && active) {
      for (const paneId of collectPaneIds(active.layout)) {
        const app = state.apps[state.panes[paneId]?.appId]
        if ((app?.kind === 'session' || app?.kind === 'dsh-terminal') && app.sessionId === sessionId) {
          return paneId
        }
      }
    }
    if (focused && state.panes[focused]) return focused
    return active ? largestPaneId(active.layout) ?? undefined : undefined
  }

  /** Source conversation of the most recent window interaction, when it is a Session. */
  sourceSessionId(): string | undefined {
    const state = this.snapshot.state
    if (!state) return undefined
    const focused = state.focusedPaneId
    const app = focused && state.panes[focused] ? state.apps[state.panes[focused]!.appId] : undefined
    if (app?.kind === 'session' || app?.kind === 'dsh-terminal') return app.sessionId
    return undefined
  }

  /**
   * Last-resort default DSH behavior for sidebar content the workbench cannot
   * host: leave workbench mode, show the source Session in the native main
   * area, and let the original DSH action open its real right Sidebar.
   */
  async fallbackToNativeSidebar(sessionId?: string): Promise<boolean> {
    if (!this.isEnabled()) return true
    this.setModeEnabled(false)
    if (sessionId) {
      try {
        this.ctx.uiWorkspace?.openSession?.(sessionId)
      } catch (error) {
        console.warn('[agent-work-studio] sidebar fallback could not select the Session:', errorMessage(error))
      }
    }
    const sidebar = this.ctx.get?.('sidebarRight') ?? this.ctx.sidebarRight
    for (let attempt = 0; attempt < 180; attempt++) {
      if (!this.isEnabled()) {
        const mounted = sidebar?.mounted?.getSnapshot?.()
        if (sessionId ? mounted === sessionId : mounted !== undefined) return true
      }
      await new Promise((resolve) => setTimeout(resolve, 16))
    }
    console.warn('[agent-work-studio] sidebar fallback timed out waiting for a DSH Session surface')
    return false
  }

  /** Host home for `~` display/resolution; available after bootstrap. */
  getHome(): string {
    return this.snapshot.home ?? '/'
  }

  /** One-shot live session summaries for action-time context; never subscribe here. */
  getSessionsSnapshot(): any {
    return this.ctx.sessions?.list?.getSnapshot?.()
  }

  /** Open the Host-native directory chooser without coupling the UI to DSH. */
  async pickDirectory(): Promise<string | null> {
    const picker = this.ctx.uiWorkspace?.pickDirectory
    if (typeof picker !== 'function') return null
    const selected = await picker.call(this.ctx.uiWorkspace)
    return typeof selected === 'string' && selected.startsWith('/') ? selected : null
  }

  /**
   * Save an already-open editable buffer before handing its file to a preview.
   * Only the snapshot captured at click time is written; edits made while the
   * write is in flight stay dirty. Missing, loading or clean buffers are no-ops.
   */
  async flushDirtyDocument(path: string): Promise<void> {
    const document = this.snapshot.state?.documents[path]
    if (!document || document.status !== 'ready' || !isDocumentDirty(document)) return
    const contentAtSave = document.content
    await workbenchApi.writeFile(path, contentAtSave)
    this.dispatch({
      type: 'docSaved',
      path,
      savedContent: contentAtSave,
      savedAt: Date.now(),
    })
  }

  /** Native non-conversation pages that can be hosted in workbench windows. */
  listNativePages(): NativePageChoice[] {
    const entries = this.slotEntries('sidebar.panellist')
      .filter((entry: any) => {
        const id = entry?.options?.id
        return typeof id === 'string' && id !== PANEL_KEY && id !== 'conversation'
      })
      .slice()
      .sort((a: any, b: any) => Number(a.options.order ?? 0) - Number(b.options.order ?? 0))
    const seen = new Set<string>()
    const pages: NativePageChoice[] = []
    for (const entry of entries) {
      const panelId = String(entry.options.id)
      if (seen.has(panelId)) continue
      seen.add(panelId)
      pages.push({ panelId, title: this.resolvePanelLabel(entry, panelId) })
    }
    return pages
  }

  /**
   * Create/reuse the DSH-native blank Session for a directory, then return its
   * id. No prompt is sent here: the regular conversation view owns the draft.
   * A missing DSH Workspace registration for the chosen directory is created
   * through the public workspace controller, keeping sidebar membership real.
   * When the chooser selected an existing Workspace, reuse its id instead of
   * resolving the folder again: DSH 0.4 allows multiple Workspaces to share
   * one directory, and only the id identifies the chosen one.
   */
  async createNativeSession(directory: string, workspaceId?: string): Promise<string> {
    const path = normalizeAbsolutePath(directory)
    const workspaces = this.ctx.workspaces
    const uiWorkspace = this.ctx.uiWorkspace
    if (!uiWorkspace || typeof uiWorkspace.connectWorkspace !== 'function') {
      throw new Error('当前 DSH 版本不支持原生新建 Session。')
    }
    let targetWorkspaceId = typeof workspaceId === 'string' && workspaceId ? workspaceId : undefined
    if (!targetWorkspaceId) {
      if (!workspaces || typeof workspaces.create !== 'function') {
        throw new Error('当前 DSH 版本不支持原生新建 Session。')
      }
      const workspace = await workspaces.create({ path })
      targetWorkspaceId = workspace.workspaceId
    }
    const sessionId = await uiWorkspace.connectWorkspace(targetWorkspaceId)
    if (typeof sessionId !== 'string' || !sessionId) throw new Error('DSH 没有返回新的会话。')
    return sessionId
  }

  /**
   * Open a native page window. Unvisited pages have no captured live props yet;
   * briefly select that page in DSH's main slot so the native bridge captures
   * its real render, then return to the workbench while consuming the dialog's
   * requested placement in openNativeFromMain.
   */
  openNativePageWindow(
    panelId: string,
    title: string,
    placement?: WindowPlacement,
    targetPageId?: string,
  ): boolean {
    const current = this.snapshot.state
    if (!current || !this.isEnabled()) return false
    if (this.captures.has(panelId)) {
      this.dispatch({
        type: 'openNativeWindow',
        panelId,
        title,
        ...(placement ? { placement } : {}),
        ...(targetPageId ? { targetPageId } : {}),
      })
      return true
    }
    if (!this.hasMainPanel(panelId)) return false
    this.clearPendingNativeOpen()
    this.pendingNativeOpen = { panelId, placement, targetPageId }
    this.ctx.layout.selectPanel(panelId)
    this.pendingNativeTimer = setTimeout(() => {
      if (this.pendingNativeOpen?.panelId !== panelId) return
      this.pendingNativeOpen = null
      this.pendingNativeTimer = undefined
      if (!this.disposed && this.isEnabled()) this.ctx.layout.selectPanel(PANEL_KEY)
    }, 1800)
    return true
  }

  sessionTitle(sessionId: string): string {
    const summary = this.ctx.sessions.list.getSnapshot().byId[sessionId]
    const title = summary?.displayTitle ?? summary?.title
    return typeof title === 'string' && title.trim() ? title.trim() : '会话'
  }

  toggleMode(): void {
    this.setModeEnabled(!this.isEnabled())
  }

  setModeEnabled(enabled: boolean): void {
    const current = this.snapshot.state
    if (!current || current.modeEnabled === enabled) return
    const activePanelId = this.activePanelId()
    if (enabled) {
      let next = current
      if (activePanelId !== PANEL_KEY) {
        this.lastNormalPanelId = activePanelId
        if (activePanelId === null) {
          const sessionId = this.currentSessionId()
          if (sessionId) {
            next = workbenchReducer(next, {
              type: 'openSessionWindow',
              sessionId,
              title: this.sessionTitle(sessionId),
            })
          }
        } else if (this.captures.has(activePanelId)) {
          next = workbenchReducer(next, {
            type: 'openNativeWindow',
            panelId: activePanelId,
            title: this.panelTitle(activePanelId),
          })
        }
      }
      this.commit({ ...next, modeEnabled: true })
      this.ctx.layout.selectPanel(PANEL_KEY)
      return
    }
    this.clearPendingNativeOpen()
    this.commit({ ...current, modeEnabled: false })
    let target = this.lastNormalPanelId
    if (target !== null && !this.hasMainPanel(target)) target = null
    this.ctx.layout.selectPanel(target)
    this.restoreNativeMainView(target)
  }

  /** Called by the captured native-page bridge when DSH selects another panel. */
  openNativeFromMain(panelId: string): void {
    if (!this.isEnabled()) return
    const current = this.snapshot.state
    if (!current) return
    const pending = this.pendingNativeOpen?.panelId === panelId ? this.pendingNativeOpen : null
    const next = workbenchReducer(current, {
      type: 'openNativeWindow',
      panelId,
      title: this.panelTitle(panelId),
      ...(pending?.placement ? { placement: pending.placement } : {}),
      ...(pending?.targetPageId ? { targetPageId: pending.targetPageId } : {}),
    })
    if (pending) {
      this.clearPendingNativeOpen()
    }
    if (next !== current) this.commit(next)
    this.ctx.layout.selectPanel(PANEL_KEY)
  }

  /** Called by the root Conversation bridge after DSH has retained its target. */
  openSessionFromMain(sessionId: string | null): void {
    if (!this.isEnabled()) return
    const current = this.snapshot.state
    if (!current) return
    const next = sessionId
      ? workbenchReducer(current, {
          type: 'openSessionWindow',
          sessionId,
          title: this.sessionTitle(sessionId),
        })
      : current
    if (next !== current) this.commit(next)
    this.ctx.layout.selectPanel(PANEL_KEY)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribeSessionList?.()
    this.unsubscribeSessionList = undefined
    this.unsubscribeLocalTerminalExit?.()
    this.unsubscribeLocalTerminalExit = undefined
    this.sessionRetainWarnings.clear()
    this.sessionSyncScheduled = false
    this.viewedSessionSyncScheduled = false
    this.viewedSessionWarnings.clear()
    if (this.saveTimer !== undefined) clearTimeout(this.saveTimer)
    this.clearPendingNativeOpen()
    const current = this.snapshot.state
    if (current?.modeEnabled) this.restoreNativeMainView(this.activePanelId())
    if (current) void workbenchApi.saveState(toPersistedState(current)).catch(() => undefined)
    for (const held of this.sessionReferences.values()) {
      try {
        held.reference.release()
      } catch {
        // the Client may already be gone during shutdown
      }
    }
    this.sessionReferences.clear()
    this.referenceListeners.clear()
    disposeAllPaneRuntimes()
  }

  private patch(patch: Partial<Omit<ControllerSnapshot, 'revision'>>): void {
    this.snapshot = { ...this.snapshot, ...patch, revision: this.snapshot.revision + 1 }
    for (const listener of [...this.listeners]) listener()
  }

  /** A local shell ended on its own: close its page wherever that page now lives. */
  private closeExitedTerminalTab(tabId: string): void {
    if (this.disposed) return
    const state = this.snapshot.state
    if (!state) return
    const location = findTerminalTab(state, tabId)
    if (!location) return
    this.dispatch({
      type: 'closeTerminalTab',
      paneId: location.paneId,
      tabId: location.tab.id,
    })
  }

  private async boot(): Promise<void> {
    try {
      const result = await workbenchApi.bootstrap()
      if (this.disposed) return
      const restoredState =
        result.state && result.state.workspaceRoot === result.root
          ? migratePersistedState(result.state)
          : null
      const restored = restoredState ? fromPersistedState(restoredState) : createInitialState(result.root)
      this.syncSessionReferences(restored)
      this.patch({ booting: false, state: restored, home: result.home, bootError: null })
      if (restored.modeEnabled) {
        const active = this.activePanelId()
        if (active !== PANEL_KEY) this.lastNormalPanelId = active
        this.ctx.layout.selectPanel(PANEL_KEY)
      }
      this.scheduleViewedSessionSync()
      this.scheduleSave()
    } catch (error) {
      if (!this.disposed) this.patch({ booting: false, bootError: errorMessage(error) })
    }
  }

  private commit(next: WorkbenchState): void {
    const previous = this.snapshot.state
    if (previous) {
      for (const paneId of Object.keys(previous.panes)) {
        if (!(paneId in next.panes)) disposePaneRuntimes(paneId)
      }
      // A tab can leave one window and immediately appear in another during a
      // split/move/merge. Only pages absent from the entire next state end
      // their backend terminal; moving a page keeps its stable runtime key.
      const liveTabIds = new Set(listTerminalTabs(next).map((entry) => entry.tab.id))
      for (const { tab } of listTerminalTabs(previous)) {
        if (liveTabIds.has(tab.id)) continue
        if (tab.kind === 'terminal') {
          void workbenchApi.ptyKill(tab.id).catch(() => undefined)
          disposePaneRuntimes(tab.id)
        } else {
          this.sidebarBridge?.closeDshTerminal(tab, tab.id)
        }
      }
    }
    this.syncSessionReferences(next)
    this.patch({ state: next, saveError: null })
    this.scheduleViewedSessionSync()
    if (
      !previous
      || previous.schemaVersion !== next.schemaVersion
      || previous.workspaceRoot !== next.workspaceRoot
      || previous.modeEnabled !== next.modeEnabled
      || previous.pages !== next.pages
      || previous.activePageId !== next.activePageId
      || previous.panes !== next.panes
      || previous.apps !== next.apps
      || previous.documents !== next.documents
      || previous.editorSettings !== next.editorSettings
      || previous.settings !== next.settings
      || previous.paneUi !== next.paneUi
    ) {
      this.scheduleSave()
    }
  }

  private syncSessionReferences(state: WorkbenchState): void {
    let changed = false
    for (const [appId, held] of this.sessionReferences) {
      const app = state.apps[appId]
      if (app?.kind === 'session' && app.sessionId === held.sessionId) continue
      try {
        held.reference.release()
      } catch {
        // already released
      }
      this.sessionReferences.delete(appId)
      changed = true
    }
    for (const app of Object.values(state.apps)) {
      if (app.kind !== 'session' || !app.sessionId || this.sessionReferences.has(app.id)) continue
      try {
        const target = app.sessionParentId && app.sessionMode
          ? {
              parentSessionId: app.sessionParentId,
              childSessionId: app.sessionId,
              mode: app.sessionMode,
            }
          : app.sessionId
        const reference = this.ctx.sessions.retain(target, {
          source: 'agentWorkStudio',
          facets: { conversation: true },
        })
        this.sessionReferences.set(app.id, { sessionId: app.sessionId, reference })
        this.sessionRetainWarnings.delete(app.id)
        changed = true
      } catch (error) {
        if (!this.sessionRetainWarnings.has(app.id)) {
          this.sessionRetainWarnings.add(app.id)
          console.warn('[agent-work-studio] could not retain Session:', errorMessage(error))
        }
      }
    }
    if (changed) {
      for (const listener of [...this.referenceListeners]) listener()
    }
  }

  /** The list publishes its first hydrated entries after boot; coalesce retries. */
  private scheduleSessionSync(): void {
    if (this.sessionSyncScheduled || this.disposed) return
    this.sessionSyncScheduled = true
    queueMicrotask(() => {
      this.sessionSyncScheduled = false
      const state = this.snapshot.state
      if (!this.disposed && state) this.syncSessionReferences(state)
    })
  }

  private scheduleSave(): void {
    if (this.saveTimer !== undefined) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined
      void this.flushSave()
    }, 450)
  }

  private async flushSave(): Promise<void> {
    const state = this.snapshot.state
    if (!state || this.disposed) return
    const sequence = ++this.saveSequence
    this.patch({ saving: true })
    try {
      await workbenchApi.saveState(toPersistedState(state))
      if (!this.disposed && sequence === this.saveSequence) this.patch({ saving: false, saveError: null })
    } catch (error) {
      if (!this.disposed && sequence === this.saveSequence) {
        this.patch({ saving: false, saveError: errorMessage(error) })
      }
    }
  }

  private activePanelId(): string | null {
    return this.ctx.layout.panelInfo.getSnapshot().activePanelId
  }

  private hasMainPanel(panelId: string): boolean {
    const entries = this.ctx.slots.entriesOfSlot?.('main') ?? this.ctx.slots.entries('main')
    return entries.some((entry: any) => entry.options?.key === panelId)
  }

  private currentSessionId(): string | null {
    const list = this.ctx.sessions.list.getSnapshot()
    return (
      list.ids.find((id: string) => (list.byId[id]?.retainedBy?.mainView ?? 0) > 0) ?? null
    )
  }

  private panelTitle(panelId: string): string {
    const entry = this.slotEntries('sidebar.panellist')
      .find((candidate: any) => candidate.options?.id === panelId)
    return this.resolvePanelLabel(entry, panelId)
  }

  private resolvePanelLabel(entry: any, panelId: string): string {
    let label = entry?.options?.label
    if (typeof label === 'function') {
      try {
        label = label()
      } catch {
        label = undefined
      }
    }
    return typeof label === 'string' && label.trim() ? label.trim() : (PANEL_TITLES[panelId] ?? panelId)
  }

  private slotEntries(slot: string): any[] {
    const slots = this.ctx.slots
    const entries = typeof slots.entriesOfSlot === 'function'
      ? slots.entriesOfSlot(slot)
      : slots.entries(slot)
    return Array.isArray(entries) ? entries : []
  }

  private clearPendingNativeOpen(): void {
    if (this.pendingNativeTimer !== undefined) clearTimeout(this.pendingNativeTimer)
    this.pendingNativeTimer = undefined
    this.pendingNativeOpen = null
  }
}
