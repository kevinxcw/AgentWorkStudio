/**
 * Captures DSH right-Sidebar open requests while workbench mode is enabled.
 *
 * DSH's right Sidebar controller writes through a mounted Session surface.
 * Workbench mode deliberately has no such surface: each conversation is an
 * embedded SessionProvider window. The bridge therefore runs before the
 * controller's `require()` step, routes kinds the workbench understands to
 * ordinary workbench windows, and otherwise leaves workbench mode and replays
 * the original DSH action after the real Session surface exists.
 */
import { normalizeAbsolutePath } from '../shared/paths'
import { listTerminalTabs } from '../shared/terminalTabs'
import type { TerminalTab, WindowPlacement } from '../shared/types'
import { isHtmlPath, isImagePath, isReadonlyDocumentPath } from '../shared/fileKinds'
import { safeBrowserUrl } from '../shared/browserAddress'
import { requestHeadingReveal } from './markdown/navigation'
import { requestHtmlPreviewRefresh } from './ui/state/htmlPreviewRefresh'
import { errorMessage, workbenchApi } from './api'
import { createServiceContext } from './services'
import type { WorkbenchController } from './workbenchController'

type ParsedFileAddress =
  | { scope: 'session'; sessionId: string; path: string }
  | { scope: 'absolute'; path: string }

interface ParsedSubagentAddress {
  sessionId: string
  parentSessionId?: string
  mode?: 'one-shot' | 'continuable' | 'unknown'
}

interface TerminalOpenInput {
  terminalId?: string
  shellPath?: string
  title?: string
}

const FILE_ADDRESS_PREFIX = 'dsh-resource://file/'
const SUBAGENT_CHAT_PREFIX = 'dsh-resource://subagentchat/session/'
const SUBAGENT_MODES = new Set(['one-shot', 'continuable', 'unknown'])
const TERMINAL_CONTENT_PREFIX = 'aws-dsh-terminal:'
const SIDEBAR_METHODS = [
  'openResource',
  'openResourceIn',
  'openTab',
  'openTabIn',
  'openContent',
  'openTabFromTarget',
] as const

export function parseFileAddress(address: string): ParsedFileAddress | undefined {
  try {
    if (!address.startsWith(FILE_ADDRESS_PREFIX)) return undefined
    const end = address.search(/[?#]/)
    const [scope, ...rest] = address
      .slice(FILE_ADDRESS_PREFIX.length, end === -1 ? undefined : end)
      .split('/')
    if (scope === 'session') {
      const [id, ...segments] = rest
      if (!id || segments.length === 0) return undefined
      return {
        scope,
        sessionId: decodeURIComponent(id),
        path: segments.map(decodeURIComponent).join('/'),
      }
    }
    if (scope === 'absolute') {
      const unc = rest[0] === '' && rest.length > 1
      const segments = (unc ? rest.slice(1) : rest).map(decodeURIComponent)
      if (segments.length === 0 || segments[0] === '') return undefined
      if (unc) return { scope, path: `//${segments.join('/')}` }
      return {
        scope,
        path: /^[A-Za-z]:$/.test(segments[0] ?? '') ? segments.join('/') : `/${segments.join('/')}`,
      }
    }
    return undefined
  } catch {
    return undefined
  }
}

export function parseSubagentChatAddress(address: string): ParsedSubagentAddress | undefined {
  if (!address.startsWith(SUBAGENT_CHAT_PREFIX)) return undefined
  try {
    const url = new URL(address)
    if (url.protocol !== 'dsh-resource:' || url.hostname.toLowerCase() !== 'subagentchat') return undefined
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts.length !== 2 || parts[0] !== 'session') return undefined
    const sessionId = decodeURIComponent(parts[1] ?? '')
    if (!sessionId) return undefined
    if (url.search === '') return { sessionId }
    const parentSessionId = url.searchParams.get('parent')
    const mode = url.searchParams.get('mode')
    if (!parentSessionId || !mode || !SUBAGENT_MODES.has(mode)) return undefined
    return {
      sessionId,
      parentSessionId,
      mode: mode as ParsedSubagentAddress['mode'],
    }
  } catch {
    return undefined
  }
}

function terminalContentId(paneId: string): string {
  return `${TERMINAL_CONTENT_PREFIX}${paneId}`
}

function sessionTitle(summary: any, fallback: string): string {
  const title = summary?.displayTitle ?? summary?.title
  return typeof title === 'string' && title.trim() ? title.trim() : fallback
}

export function installSidebarRightBridge(ctx: any, controller: WorkbenchController): () => void {
  const services = createServiceContext(ctx)
  const sidebar = services.get?.('sidebarRight') ?? services.sidebarRight
  if (!sidebar) return () => undefined
  return new SidebarRightBridge(services, controller, sidebar).install()
}

class SidebarRightBridge {
  private readonly originals = new Map<string, (...args: any[]) => any>()
  private readonly wrappers = new Map<string, (...args: any[]) => any>()
  private readonly watchers = new Map<string, () => void>()
  private readonly agentControlled = new Map<string, Set<string>>()
  private readonly agentRunningTerminals = new Map<string, Set<string>>()
  private terminals: any | undefined
  private originalRetainTabs: ((tabs: readonly any[]) => void) | undefined
  private nativeTerminalTabs: readonly any[] = []
  private ownTerminalTabs: readonly any[] = []
  private retainTabsWrapper: ((tabs: readonly any[]) => void) | undefined
  private unsubscribeController: (() => void) | undefined
  private lastOwnTabsKey = ''
  private lastWatchKey = ''
  private disposed = false

  constructor(
    private readonly ctx: any,
    private readonly controller: WorkbenchController,
    private readonly sidebar: any,
  ) {}

  install(): () => void {
    this.terminals = this.ctx.get?.('webTerminals') ?? this.ctx.webTerminals
    this.patchSidebar()
    if (this.terminals) this.patchTerminalHolds()
    this.unsubscribeController = this.controller.subscribe(() => this.syncFromState(true))
    this.controller.setSidebarBridge({
      viewForDshTerminal: (app, tabId) => this.viewForDshTerminal(app, tabId),
      closeDshTerminal: (app, tabId) => this.closeDshTerminal(app, tabId),
      refresh: () => this.refreshTerminalHolds(),
    })
    this.syncFromState(true)
    return () => this.dispose()
  }

  private patchSidebar(): void {
    const wrappers: Record<string, (...args: any[]) => any> = {
      openResource: (address: string, options?: any) => this.openResource(address, options),
      openResourceIn: (sessionId: string, address: string, options?: any) =>
        this.openResourceIn(sessionId, address, options),
      openTab: (kind: string, options?: any) => this.openTab(kind, options),
      openTabIn: (sessionId: string, kind: string, options?: any) =>
        this.openTabIn(sessionId, kind, options),
      openContent: (kind: string, content: any, options?: any) =>
        this.openContent(kind, content, options),
      openTabFromTarget: (kind: string, target: any) => this.openTabFromTarget(kind, target),
    }
    for (const method of SIDEBAR_METHODS) {
      const original = this.sidebar[method]
      if (typeof original !== 'function') continue
      const wrapper = wrappers[method]!
      this.originals.set(method, original)
      this.wrappers.set(method, wrapper)
      try {
        this.sidebar[method] = wrapper
      } catch (error) {
        console.warn(`[agent-work-studio] could not bridge sidebarRight.${method}:`, errorMessage(error))
      }
    }
  }

  private restoreSidebar(): void {
    for (const [method, wrapper] of this.wrappers) {
      if (this.sidebar[method] !== wrapper) continue
      const original = this.originals.get(method)
      if (original) this.sidebar[method] = original
    }
    this.wrappers.clear()
    this.originals.clear()
  }

  private patchTerminalHolds(): void {
    if (!this.terminals || typeof this.terminals.retainTabs !== 'function') {
      this.terminals = undefined
      return
    }
    this.originalRetainTabs = this.terminals.retainTabs.bind(this.terminals)
    this.retainTabsWrapper = (tabs: readonly any[]) => {
      this.nativeTerminalTabs = Array.isArray(tabs) ? tabs : []
      if (!this.disposed) this.originalRetainTabs?.(this.allTerminalTabs())
    }
    try {
      this.terminals.retainTabs = this.retainTabsWrapper
    } catch (error) {
      console.warn('[agent-work-studio] could not bridge webTerminals.retainTabs:', errorMessage(error))
      this.terminals = undefined
      this.originalRetainTabs = undefined
      this.retainTabsWrapper = undefined
    }
  }

  private allTerminalTabs(): readonly any[] {
    const all = [...this.nativeTerminalTabs, ...this.ownTerminalTabs]
    return all
  }

  private refreshTerminalHolds(): void {
    if (!this.terminals || typeof this.originalRetainTabs !== 'function') return
    this.originalRetainTabs(this.allTerminalTabs())
  }

  private original(method: typeof SIDEBAR_METHODS[number]): (...args: any[]) => any {
    const original = this.originals.get(method)
    if (!original) return (...args: any[]) => this.sidebar[method]?.(...args)
    return (...args: any[]) => original.apply(this.sidebar, args)
  }

  private enabled(): boolean {
    return this.controller.isEnabled()
  }

  private sourceSessionId(): string | undefined {
    const fromController = this.controller.sourceSessionId()
    if (fromController) return fromController
    const active = typeof document !== 'undefined' ? document.activeElement : null
    const element = active instanceof Element
      ? active.closest<HTMLElement>('[data-testid="workbench-session-window"][data-session-id]')
      : null
    return element?.dataset.sessionId || undefined
  }

  private resourceSourceSession(address: string): string | undefined {
    const file = parseFileAddress(address)
    if (file?.scope === 'session') return file.sessionId
    const chat = parseSubagentChatAddress(address)
    if (chat?.parentSessionId) return chat.parentSessionId
    return this.sourceSessionId()
  }

  private openResource(address: string, options: any = {}): void {
    if (!this.enabled()) {
      this.original('openResource')(address, options)
      return
    }
    const source = this.resourceSourceSession(address)
    const fallback = () => this.original('openResource')(address, options)
    if (!this.routeResource(source, address, options, fallback)) {
      this.fallback(source, '支持该右侧栏资源', fallback)
    }
  }

  private openResourceIn(sessionId: string, address: string, options: any = {}): void {
    if (!this.enabled()) {
      this.original('openResourceIn')(sessionId, address, options)
      return
    }
    const fallback = () => this.original('openResourceIn')(sessionId, address, options)
    if (!this.routeResource(sessionId, address, options, fallback)) {
      this.fallback(sessionId, '支持该右侧栏资源', fallback)
    }
  }

  private openTab(kind: string, options: any = {}): void {
    if (!this.enabled()) {
      this.original('openTab')(kind, options)
      return
    }
    const source = this.sourceSessionId()
    const fallback = () => this.original('openTab')(kind, options)
    if (!this.routeTab(source, kind, options)) {
      this.fallback(source, `支持 ${kind} 侧栏页`, fallback)
    }
  }

  private openTabIn(sessionId: string, kind: string, options: any = {}): void {
    if (!this.enabled()) {
      this.original('openTabIn')(sessionId, kind, options)
      return
    }
    const fallback = () => this.original('openTabIn')(sessionId, kind, options)
    if (!this.routeTab(sessionId, kind, options)) {
      this.fallback(sessionId, `支持 ${kind} 侧栏页`, fallback)
    }
  }

  private openContent(kind: string, content: any, options: any = {}): void {
    if (!this.enabled()) {
      this.original('openContent')(kind, content, options)
      return
    }
    const source = this.sourceSessionId()
    const fallback = () => this.original('openContent')(kind, content, options)
    this.fallback(source, `支持 ${kind} 侧栏内容`, fallback)
  }

  private openTabFromTarget(kind: string, target: any): void {
    if (!this.enabled()) {
      this.original('openTabFromTarget')(kind, target)
      return
    }
    const sessionId = typeof target?.sessionId === 'string' ? target.sessionId : this.sourceSessionId()
    const fallback = () => this.original('openTab')(kind)
    if (!this.routeTab(sessionId, kind, {})) {
      this.fallback(sessionId, `支持 ${kind} 侧栏页`, fallback)
    }
  }

  /** Returns true once the request was claimed, including an async route that will fallback on failure. */
  private routeResource(
    sourceSessionId: string | undefined,
    address: string,
    options: any,
    fallback: () => void,
  ): boolean {
    const file = parseFileAddress(address)
    if (file) {
      void this.openFileResource(file, sourceSessionId, address, fallback)
      return true
    }
    const chat = parseSubagentChatAddress(address)
    if (chat) {
      return this.openSidebarSession(chat, options, sourceSessionId)
    }
    return false
  }

  private routeTab(
    sessionId: string | undefined,
    kind: string,
    options: any,
  ): boolean {
    if (kind === 'browser') {
      const raw = options?.params?.url
      const url = typeof raw === 'string' ? safeBrowserUrl(raw) : undefined
      const placement = this.placementFromOptions(options, sessionId)
      this.controller.dispatch({
        type: 'createWindow',
        spec: { kind: 'browser', ...(url ? { url } : {}) },
        ...(placement ? { placement } : {}),
      })
      return true
    }
    if (kind !== 'terminal') return false
    if (!sessionId) return false
    const params = options?.params
    const input: TerminalOpenInput = {}
    if (params && typeof params.terminalId === 'string' && params.terminalId) input.terminalId = params.terminalId
    if (params && typeof params.shellPath === 'string' && params.shellPath) input.shellPath = params.shellPath
    // DSH's own AgentTerminalOpener calls the same openTabIn API as a user.
    // A known roster terminal created by the Agent is background work and
    // must not activate/switch workspaces when it is observed here first.
    const automatic = input.terminalId !== undefined
      && this.agentRunningTerminals.get(sessionId)?.has(input.terminalId) === true
    const placement = automatic ? undefined : this.placementFromOptions(options, sessionId)
    this.openTerminalWindow(sessionId, input, { automatic, ...(placement ? { placement } : {}) })
    return true
  }

  private openSidebarSession(
    chat: ParsedSubagentAddress,
    options: any,
    sourceSessionId: string | undefined,
  ): boolean {
    const state = this.controller.getSnapshot().state
    if (!state) return false
    const summary = this.ctx.sessions?.list?.getSnapshot?.().byId?.[chat.sessionId]
    const title = sessionTitle(summary, chat.sessionId)
    const placement = this.placementFromOptions(options, sourceSessionId)
    this.controller.dispatch({
      type: 'openSessionWindow',
      sessionId: chat.sessionId,
      title,
      ...(chat.parentSessionId && chat.mode
        ? { parentSessionId: chat.parentSessionId, mode: chat.mode }
        : {}),
      ...(placement ? { placement } : {}),
    })
    return true
  }

  private placementFromOptions(options: any, sourceSessionId?: string): any {
    const state = this.controller.getSnapshot().state
    const explicitPaneId = typeof options?.paneId === 'string'
      && state?.panes[options.paneId]
      ? options.paneId
      : undefined
    const targetPaneId = explicitPaneId ?? this.controller.anchorPaneForSession(sourceSessionId)
    if (!targetPaneId) return undefined
    return { targetPaneId, zone: 'right' }
  }

  private async openFileResource(
    file: ParsedFileAddress,
    sourceSessionId: string | undefined,
    address: string,
    fallback: () => void,
  ): Promise<void> {
    try {
      const sessionId = file.scope === 'session' ? file.sessionId : sourceSessionId
      const path = this.resolveFilePath(file)
      // Capture the source before awaiting disk stat. A background Agent event
      // or the user changing workspaces during the request must not redirect it.
      const anchor = (sessionId ? this.controller.anchorPaneForSession(sessionId) : undefined)
        ?? this.controller.anchorPaneForSession()
      if (!anchor) throw new Error('没有可用的工作台窗口锚点')
      const info = await workbenchApi.statPath(path)
      if (info.kind === 'directory') {
        this.controller.dispatch({
          type: 'createWindow',
          spec: {
            kind: 'files',
            fileRoot: info.path,
            showHidden: this.controller.getSnapshot().state?.settings.files.showHiddenByDefault ?? false,
          },
          placement: { targetPaneId: anchor, zone: 'right' },
        })
        return
      }
      if (isHtmlPath(info.path)) {
        await this.controller.flushDirtyDocument(info.path)
        requestHtmlPreviewRefresh(info.path)
        this.controller.dispatch({ type: 'openLinkedFile', fromPaneId: anchor, path: info.path })
        this.revealFileAddressFragment(info.path, address)
        return
      }
      if (isImagePath(info.path) || isReadonlyDocumentPath(info.path)) {
        this.controller.dispatch({ type: 'openLinkedFile', fromPaneId: anchor, path: info.path })
        this.revealFileAddressFragment(info.path, address)
        return
      }
      // Text/code/CSV files share the workbench buffer path. A binary or
      // oversized file is not a workbench text window: surface the failure so
      // the caller can use DSH's default behavior instead of an error editor.
      await workbenchApi.readFile(info.path)
      this.controller.dispatch({ type: 'openLinkedFile', fromPaneId: anchor, path: info.path })
      this.revealFileAddressFragment(info.path, address)
    } catch (error) {
      console.warn('[agent-work-studio] sidebar file route failed, using DSH fallback:', errorMessage(error))
      this.fallback(sourceSessionId, '以工作台窗口打开该文件', fallback)
    }
  }

  private resolveFilePath(file: ParsedFileAddress): string {
    if (file.scope === 'absolute') {
      if (!file.path.startsWith('/')) throw new Error('只支持本机 POSIX 绝对路径')
      return normalizeAbsolutePath(file.path)
    }
    if (file.path.startsWith('/')) return normalizeAbsolutePath(file.path)
    const summary = this.ctx.sessions?.list?.getSnapshot?.().byId?.[file.sessionId]
    const cwd = typeof summary?.cwd === 'string' && summary.cwd.startsWith('/') ? summary.cwd : undefined
    if (!cwd) throw new Error('无法确定会话目录来解析相对文件路径')
    return normalizeAbsolutePath(`${cwd}/${file.path}`)
  }

  private revealFileAddressFragment(path: string, address: string): void {
    // DSH file addresses keep an authored path's '#' encoded as a path segment.
    // A query-string line parameter is not a heading and is intentionally left
    // to the shared file viewer's own restoration behavior.
    const hash = address.indexOf('#')
    if (hash === -1) return
    try {
      const fragment = decodeURIComponent(address.slice(hash + 1))
      if (fragment && !fragment.includes('/')) requestHeadingReveal(path, fragment)
    } catch {
      // malformed fragment is just ignored
    }
  }

  private openTerminalWindow(
    sessionId: string,
    input: TerminalOpenInput,
    context: { automatic?: boolean; placement?: WindowPlacement } = {},
  ): void {
    const summary = this.ctx.sessions?.list?.getSnapshot?.().byId?.[sessionId]
    const directory = typeof summary?.cwd === 'string' && summary.cwd.startsWith('/') ? summary.cwd : undefined
    this.controller.dispatch({
      type: 'openDshTerminalWindow',
      sessionId,
      ...(input.terminalId ? { terminalId: input.terminalId } : {}),
      ...(input.shellPath ? { shellPath: input.shellPath } : {}),
      ...(input.shellPath ? {} : input.title ? { title: input.title } : {}),
      ...(directory ? { directory } : {}),
      ...(context.placement ? { placement: context.placement } : {}),
      ...(context.automatic ? { activate: false } : {}),
    })
  }

  private fallback(sessionId: string | undefined, what: string, action: () => void): void {
    void (async () => {
      console.warn(`[agent-work-studio] workbench has no window bridge for ${what}; using the default DSH sidebar`)
      const ready = await this.controller.fallbackToNativeSidebar(sessionId)
      if (!ready) {
        console.error('[agent-work-studio] DSH sidebar fallback did not reach a Session surface')
        return
      }
      try {
        action()
      } catch (error) {
        console.error('[agent-work-studio] DSH sidebar fallback failed:', error)
      }
    })()
  }

  private viewForDshTerminal(app: any, tabId: string): any {
    if (!this.terminals || typeof this.terminals.view !== 'function' || !app.sessionId) return undefined
    try {
      return this.terminals.view(
        app.sessionId,
        tabId,
        terminalContentId(tabId),
        app.dshTerminalId,
        app.dshShellPath,
      )
    } catch (error) {
      console.warn('[agent-work-studio] could not open DSH terminal view:', errorMessage(error))
      return undefined
    }
  }

  private closeDshTerminal(app: any, tabId: string): void {
    if (!this.terminals || typeof this.terminals.close !== 'function' || !app.sessionId) return
    try {
      const contentId = terminalContentId(tabId)
      const terminalId = app.dshTerminalId
        ?? this.terminals.boundTerminal?.(app.sessionId, contentId)
      this.terminals.close(app.sessionId, tabId, contentId, terminalId)
    } catch (error) {
      console.warn('[agent-work-studio] could not close DSH terminal window:', errorMessage(error))
    }
  }

  private syncFromState(allowOpen: boolean): void {
    if (this.disposed) return
    const state = this.controller.getSnapshot().state
    const enabled = this.enabled() && !!state
    const ownTabs: any[] = []
    const sessions = new Set<string>()
    if (state) {
      for (const pane of Object.values(state.panes)) {
        const app = state.apps[pane.appId]
        if (!app) continue
        if (app.kind === 'session' && app.sessionId) sessions.add(app.sessionId)
      }
      for (const { tab } of listTerminalTabs(state)) {
        if (tab.kind !== 'dsh-terminal' || !tab.sessionId) continue
        sessions.add(tab.sessionId)
        ownTabs.push({
          sessionId: tab.sessionId,
          tabId: tab.id,
          contentId: terminalContentId(tab.id),
        })
      }
    }
    const ownTabsKey = JSON.stringify(ownTabs)
    if (ownTabsKey !== this.lastOwnTabsKey) {
      this.lastOwnTabsKey = ownTabsKey
      this.ownTerminalTabs = ownTabs
      if (this.terminals) this.originalRetainTabs?.(this.allTerminalTabs())
    }
    const watchKey = enabled ? [...sessions].sort().join('\u0000') : ''
    if (watchKey !== this.lastWatchKey) {
      this.lastWatchKey = watchKey
      this.syncWatchers(enabled ? [...sessions] : [], allowOpen)
    }
    if (!enabled) {
      for (const stop of this.watchers.values()) stop()
      this.watchers.clear()
      this.agentControlled.clear()
      this.agentRunningTerminals.clear()
    }
  }

  private syncWatchers(sessions: string[], allowOpen: boolean): void {
    if (!this.terminals || typeof this.terminals.watch !== 'function') return
    for (const [sessionId, stop] of this.watchers) {
      if (sessions.includes(sessionId)) continue
      stop()
      this.watchers.delete(sessionId)
      this.agentControlled.delete(sessionId)
      this.agentRunningTerminals.delete(sessionId)
    }
    for (const sessionId of sessions) {
      if (this.watchers.has(sessionId)) continue
      try {
        const stop = this.terminals.watch(sessionId, (roster: readonly any[]) => {
          this.onTerminalRoster(sessionId, roster, allowOpen)
        })
        if (typeof stop === 'function') this.watchers.set(sessionId, stop)
      } catch (error) {
        console.warn('[agent-work-studio] could not watch DSH persistent terminals:', errorMessage(error))
      }
    }
  }

  private onTerminalRoster(sessionId: string, roster: readonly any[], allowOpen: boolean): void {
    if (this.disposed || !this.enabled()) return
    const list = Array.isArray(roster) ? roster : []
    this.agentRunningTerminals.set(
      sessionId,
      new Set(
        list
          .filter((info) => info.origin === 'agent' && info.state === 'running')
          .map((info) => String(info.id)),
      ),
    )
    const listed = new Set(list.map((info) => String(info.id)))
    const exited = new Set(
      list
        .filter((info) => info.state === 'exited')
        .map((info) => String(info.id)),
    )
    const previousControlled = this.agentControlled.get(sessionId) ?? new Set<string>()
    const ended = [...previousControlled].filter((id) => !listed.has(id))
    const controlled = new Set(
      list
        .filter((info) => info.origin === 'agent' && info.control === 'agent')
        .map((info) => String(info.id)),
    )
    this.agentControlled.set(sessionId, controlled)

    if (allowOpen) {
      for (const info of list) {
        if (info.origin !== 'agent' || info.state !== 'running') continue
        const terminalId = String(info.id)
        if (this.hasDshTerminalWindow(sessionId, terminalId)) continue
        this.openTerminalWindow(sessionId, {
          terminalId,
          title: typeof info.title === 'string' && info.title.trim() ? info.title : undefined,
        }, { automatic: true })
      }
    }

    // Unlike DSH's native sidebar, workbench terminal pages close themselves
    // when their process ends. Match both restored tabs (saved terminal id)
    // and new tabs whose terminal id is only known through their content
    // binding. Agent terminals that leave the roster while still controlled
    // keep DSH's existing close semantics too.
    const endedIds = new Set([...ended, ...exited])
    if (endedIds.size > 0) {
      const state = this.controller.getSnapshot().state
      if (!state) return
      for (const { paneId, tab } of listTerminalTabs(state)) {
        if (tab.kind !== 'dsh-terminal' || tab.sessionId !== sessionId) continue
        const terminalId = this.dshTerminalIdOf(tab)
        if (terminalId && endedIds.has(terminalId)) {
          this.controller.dispatch({ type: 'closeTerminalTab', paneId, tabId: tab.id })
        }
      }
    }
  }

  private dshTerminalIdOf(tab: TerminalTab): string | undefined {
    if (tab.dshTerminalId) return tab.dshTerminalId
    if (!tab.sessionId || typeof this.terminals?.boundTerminal !== 'function') return undefined
    try {
      const terminalId = this.terminals.boundTerminal(
        tab.sessionId,
        terminalContentId(tab.id),
      )
      return typeof terminalId === 'string' && terminalId ? terminalId : undefined
    } catch {
      return undefined
    }
  }

  private hasDshTerminalWindow(sessionId: string, terminalId: string): boolean {
    const state = this.controller.getSnapshot().state
    if (!state) return false
    return listTerminalTabs(state).some(
      ({ tab }) => tab.kind === 'dsh-terminal'
        && tab.sessionId === sessionId
        && tab.dshTerminalId === terminalId,
    )
  }

  private dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribeController?.()
    this.unsubscribeController = undefined
    this.restoreSidebar()
    for (const stop of this.watchers.values()) stop()
    this.watchers.clear()
    this.agentControlled.clear()
    this.agentRunningTerminals.clear()
    if (this.terminals && this.retainTabsWrapper && this.terminals.retainTabs === this.retainTabsWrapper) {
      try {
        this.originalRetainTabs?.(this.nativeTerminalTabs)
      } finally {
        this.terminals.retainTabs = this.originalRetainTabs ?? this.terminals.retainTabs
      }
    }
    this.controller.setSidebarBridge(undefined)
  }
}
