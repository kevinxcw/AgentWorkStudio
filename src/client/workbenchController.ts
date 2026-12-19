import type { WorkbenchState } from '../shared/types'
import { errorMessage, workbenchApi } from './api'
import { PANEL_KEY } from './constants'
import {
  createInitialState,
  fromPersistedState,
  migratePersistedState,
  toPersistedState,
  workbenchReducer,
  type WorkbenchAction,
} from './ui/state/workbench'

/** A DSH main page captured at its real slot render and reusable in a window. */
export interface NativeViewCapture {
  component: (props: any) => any
  props: Record<string, any>
}

interface ControllerSnapshot {
  revision: number
  booting: boolean
  state: WorkbenchState | null
  bootError: string | null
  saveError: string | null
  saving: boolean
}

interface HeldSession {
  sessionId: string
  reference: any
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
    bootError: null,
    saveError: null,
    saving: false,
  }
  private listeners = new Set<() => void>()
  private captures = new Map<string, NativeViewCapture>()
  private sessionReferences = new Map<string, HeldSession>()
  private saveTimer: ReturnType<typeof setTimeout> | undefined
  private saveSequence = 0
  private started = false
  private disposed = false
  private lastNormalPanelId: string | null = null

  constructor(private readonly ctx: any) {}

  getSnapshot = (): ControllerSnapshot => this.snapshot

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  isEnabled = (): boolean => this.snapshot.state?.modeEnabled === true

  start(): void {
    if (this.started || this.disposed) return
    this.started = true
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
    const next = workbenchReducer(current, action)
    if (next !== current) this.commit(next)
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
    this.commit({ ...current, modeEnabled: false })
    let target = this.lastNormalPanelId
    if (target !== null && !this.hasMainPanel(target)) target = null
    this.ctx.layout.selectPanel(target)
  }

  /** Called by the captured native-page bridge when DSH selects another panel. */
  openNativeFromMain(panelId: string): void {
    if (!this.isEnabled()) return
    const current = this.snapshot.state
    if (!current) return
    const next = workbenchReducer(current, {
      type: 'openNativeWindow',
      panelId,
      title: this.panelTitle(panelId),
    })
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
    if (this.saveTimer !== undefined) clearTimeout(this.saveTimer)
    const current = this.snapshot.state
    if (current) void workbenchApi.saveState(toPersistedState(current)).catch(() => undefined)
    for (const held of this.sessionReferences.values()) {
      try {
        held.reference.release()
      } catch {
        // the Client may already be gone during shutdown
      }
    }
    this.sessionReferences.clear()
  }

  private patch(patch: Partial<Omit<ControllerSnapshot, 'revision'>>): void {
    this.snapshot = { ...this.snapshot, ...patch, revision: this.snapshot.revision + 1 }
    for (const listener of [...this.listeners]) listener()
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
      this.patch({ booting: false, state: restored, bootError: null })
      if (restored.modeEnabled) {
        const active = this.activePanelId()
        if (active !== PANEL_KEY) this.lastNormalPanelId = active
        this.ctx.layout.selectPanel(PANEL_KEY)
      }
      this.scheduleSave()
    } catch (error) {
      if (!this.disposed) this.patch({ booting: false, bootError: errorMessage(error) })
    }
  }

  private commit(next: WorkbenchState): void {
    this.syncSessionReferences(next)
    this.patch({ state: next, saveError: null })
    this.scheduleSave()
  }

  private syncSessionReferences(state: WorkbenchState): void {
    for (const [appId, held] of this.sessionReferences) {
      const app = state.apps[appId]
      if (app?.kind === 'session' && app.sessionId === held.sessionId) continue
      try {
        held.reference.release()
      } catch {
        // already released
      }
      this.sessionReferences.delete(appId)
    }
    for (const app of Object.values(state.apps)) {
      if (app.kind !== 'session' || !app.sessionId || this.sessionReferences.has(app.id)) continue
      try {
        const reference = this.ctx.sessions.retain(app.sessionId, {
          source: 'agentWorkStudio',
          facets: { conversation: true },
        })
        this.sessionReferences.set(app.id, { sessionId: app.sessionId, reference })
      } catch (error) {
        console.warn('[agent-work-studio] could not retain Session:', errorMessage(error))
      }
    }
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
    const entries = this.ctx.slots.entries('sidebar.panellist') ?? []
    const entry = entries.find((candidate: any) => candidate.options?.id === panelId)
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
}
