import type { PtyReadResult, PtyStartRequest, PtyStartResult } from '../../../shared/types'
import { workbenchApi } from '../../api'
import { registerPaneRuntimeCleanup } from './paneRuntimeRegistry'

export type LocalTerminalStatus = 'starting' | 'running' | 'exited' | 'failed'

export interface LocalTerminalExitEvent {
  /** Stable terminal page id, independent of the containing window. */
  tabId: string
  exitCode: number | null
  generation: number
}

export interface LocalTerminalRuntimeSnapshot {
  status: LocalTerminalStatus
  exitCode: number | null
  shellName: string | null
  error: string | null
  cwd: string | null
  /** Increments on manual restart so the mounted renderer rebuilds cleanly. */
  generation: number
}

export interface LocalTerminalRuntimeApi {
  ptyStart(request: PtyStartRequest): Promise<PtyStartResult>
  ptyRead(key: string, after: number): Promise<PtyReadResult>
  ptyWrite(key: string, data: string): Promise<unknown>
  ptyResize(key: string, cols: number, rows: number): Promise<unknown>
}

export interface LocalTerminalRuntimeDependencies {
  api: LocalTerminalRuntimeApi
  schedule?: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>
  cancel?: (timer: ReturnType<typeof setTimeout>) => void
}

const DEFAULT_POLL_INTERVAL_MS = 80
const DEFAULT_START_RETRY_LIMIT = 8
const DEFAULT_SCROLLBACK_CACHE_CHARS = 8 * 1024 * 1024

const exitListeners = new Set<(event: LocalTerminalExitEvent) => void>()

/** Observe process exits independently of which terminal page is mounted. */
export function subscribeLocalTerminalExit(
  listener: (event: LocalTerminalExitEvent) => void,
): () => void {
  exitListeners.add(listener)
  return () => exitListeners.delete(listener)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function decodeTerminalChunk(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function encodeTerminalText(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/**
 * Client-side lifetime of one local terminal. It is intentionally independent
 * of React: collapsing a window, hibernating a workspace or leaving workbench
 * mode only detaches the xterm renderer. The runtime keeps polling the Host
 * PTY into its replay cache so the process and output survive a remount.
 */
export class LocalTerminalRuntime {
  private readonly api: LocalTerminalRuntimeApi
  private readonly schedule: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>
  private readonly cancel: (timer: ReturnType<typeof setTimeout>) => void
  private readonly startDirectory?: string
  private readonly chunks: string[] = []
  private cachedChars = 0
  private droppedPrefix = false
  private cursor = 0
  private cols = 80
  private rows = 24
  private token = 0
  private generation = 0
  private started = false
  private starting = false
  private disposed = false
  private pollTimer: ReturnType<typeof setTimeout> | undefined
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private listeners = new Set<() => void>()
  private dataListeners = new Set<(chunk: string) => void>()
  private parkedView: { key: string; dispose: () => void } | null = null
  private writeQueue: Promise<void> = Promise.resolve()
  private snapshot: LocalTerminalRuntimeSnapshot = {
    status: 'starting',
    exitCode: null,
    shellName: null,
    error: null,
    cwd: null,
    generation: 0,
  }

  constructor(
    private readonly tabId: string,
    startDirectory?: string,
    dependencies: Partial<LocalTerminalRuntimeDependencies> = {},
  ) {
    this.startDirectory = startDirectory
    this.api = dependencies.api ?? workbenchApi
    this.schedule = dependencies.schedule ?? ((callback, delay) => setTimeout(callback, delay))
    this.cancel = dependencies.cancel ?? ((timer) => clearTimeout(timer))
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): LocalTerminalRuntimeSnapshot => this.snapshot

  subscribeData(listener: (chunk: string) => void): () => void {
    this.dataListeners.add(listener)
    return () => this.dataListeners.delete(listener)
  }

  getChunks(): readonly string[] {
    return this.chunks.slice()
  }

  private update(patch: Partial<LocalTerminalRuntimeSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of [...this.listeners]) listener()
  }

  private appendChunk(data: string): void {
    if (!data || this.disposed) return
    this.chunks.push(data)
    this.cachedChars += data.length
    while (this.chunks.length > 1 && this.cachedChars > DEFAULT_SCROLLBACK_CACHE_CHARS) {
      const dropped = this.chunks.shift()
      if (dropped) this.cachedChars -= dropped.length
      this.droppedPrefix = true
    }
    for (const listener of [...this.dataListeners]) listener(data)
  }

  ensureStarted(): void {
    if (this.disposed || this.started || this.starting) return
    this.starting = true
    this.startWithRetries(++this.token)
  }

  private startWithRetries(token: number): void {
    let attempt = 0
    const launch = async (): Promise<void> => {
      if (this.disposed || token !== this.token) return
      try {
        const started = await this.api.ptyStart({
          key: this.tabId,
          cols: this.cols,
          rows: this.rows,
          ...(this.startDirectory ? { cwd: this.startDirectory } : {}),
        })
        if (this.disposed || token !== this.token) return
        this.starting = false
        this.started = true
        this.update({
          status: 'running',
          shellName: started.shell,
          cwd: started.cwd,
          error: null,
          exitCode: null,
        })
        this.schedulePoll(token, 0)
      } catch (error) {
        if (this.disposed || token !== this.token) return
        if (attempt < DEFAULT_START_RETRY_LIMIT - 1) {
          const delay = Math.min(2000, 250 * 2 ** attempt)
          attempt += 1
          this.retryTimer = this.schedule(() => {
            this.retryTimer = undefined
            void launch()
          }, delay)
          return
        }
        this.starting = false
        this.update({ status: 'failed', error: messageOf(error) })
      }
    }
    void launch()
  }

  private schedulePoll(token: number, delay = DEFAULT_POLL_INTERVAL_MS): void {
    if (this.disposed || token !== this.token) return
    if (this.pollTimer) this.cancel(this.pollTimer)
    this.pollTimer = this.schedule(() => {
      this.pollTimer = undefined
      void this.poll(token)
    }, delay)
  }

  private async poll(token: number): Promise<void> {
    if (this.disposed || token !== this.token) return
    try {
      const result = await this.api.ptyRead(this.tabId, this.cursor)
      if (this.disposed || token !== this.token) return
      this.cursor = result.next
      if (result.cwd && result.cwd !== this.snapshot.cwd) this.update({ cwd: result.cwd })
      for (const chunk of result.chunks) this.appendChunk(chunk.data)
      if (result.exited) {
        const exitText = result.code ?? '未知'
        this.appendChunk(encodeTerminalText(`\r\n\x1b[38;5;244m[进程已退出，退出码 ${exitText}]\x1b[0m\r\n`))
        this.update({ status: 'exited', exitCode: result.code, error: result.error ?? null })
        this.publishExit()
        return
      }
      this.schedulePoll(token)
    } catch (error) {
      if (this.disposed || token !== this.token) return
      this.update({ status: 'failed', error: messageOf(error) })
    }
  }

  async write(data: string): Promise<void> {
    if (this.disposed || this.snapshot.status !== 'running') return
    await this.api.ptyWrite(this.tabId, data)
  }

  /** Keep user keystrokes and terminal query replies ordered in one stream. */
  queueWrite(data: string): void {
    this.writeQueue = this.writeQueue
      .then(() => this.write(data))
      .catch(() => undefined)
  }

  /**
   * Keep the live xterm engine (and its DOM node) parked while a window is
   * collapsed or hibernated. Output keeps flowing into that exact terminal
   * state, so waking reattaches the existing canvas instead of replaying ANSI.
   */
  parkView(key: string, dispose: () => void): void {
    if (this.disposed) {
      dispose()
      return
    }
    this.disposeParkedView()
    this.parkedView = { key, dispose }
  }

  /** Claim a parked renderer only when its theme/settings generation matches. */
  claimView(key: string): boolean {
    const parked = this.parkedView
    this.parkedView = null
    if (!parked) return false
    if (parked.key !== key) {
      parked.dispose()
      return false
    }
    return true
  }

  private disposeParkedView(): void {
    const parked = this.parkedView
    this.parkedView = null
    parked?.dispose()
  }

  isDisposed(): boolean {
    return this.disposed
  }

  resize(cols: number, rows: number): void {
    const safeCols = Math.max(2, Math.min(500, Math.floor(cols)))
    const safeRows = Math.max(1, Math.min(300, Math.floor(rows)))
    if (safeCols === this.cols && safeRows === this.rows && !this.started) return
    this.cols = safeCols
    this.rows = safeRows
    if (this.disposed || !this.started) return
    void this.api.ptyResize(this.tabId, safeCols, safeRows).catch(() => undefined)
  }

  private publishExit(): void {
    const event: LocalTerminalExitEvent = {
      tabId: this.tabId,
      exitCode: this.snapshot.exitCode,
      generation: this.snapshot.generation,
    }
    for (const listener of [...exitListeners]) {
      try {
        listener(event)
      } catch (error) {
        console.warn('[agent-work-studio] terminal exit handler failed:', messageOf(error))
      }
    }
  }

  /** Retry after a failed/exited process using the existing stable pane key. */
  restart(): void {
    if (this.disposed) return
    this.token += 1
    if (this.pollTimer) this.cancel(this.pollTimer)
    if (this.retryTimer) this.cancel(this.retryTimer)
    this.pollTimer = undefined
    this.retryTimer = undefined
    this.started = false
    this.starting = false
    this.cursor = 0
    this.chunks.length = 0
    this.cachedChars = 0
    this.droppedPrefix = false
    this.generation += 1
    this.snapshot = {
      status: 'starting',
      exitCode: null,
      shellName: null,
      error: null,
      cwd: null,
      generation: this.generation,
    }
    for (const listener of [...this.listeners]) listener()
    this.ensureStarted()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.token += 1
    if (this.pollTimer) this.cancel(this.pollTimer)
    if (this.retryTimer) this.cancel(this.retryTimer)
    this.pollTimer = undefined
    this.retryTimer = undefined
    this.disposeParkedView()
    this.listeners.clear()
    this.dataListeners.clear()
    this.chunks.length = 0
    this.cachedChars = 0
  }

  hasDroppedPrefix(): boolean {
    return this.droppedPrefix
  }
}

const runtimes = new Map<string, LocalTerminalRuntime>()

export function getLocalTerminalRuntime(
  paneId: string,
  startDirectory?: string,
): LocalTerminalRuntime {
  let runtime = runtimes.get(paneId)
  if (runtime) return runtime
  runtime = new LocalTerminalRuntime(paneId, startDirectory)
  runtimes.set(paneId, runtime)
  registerPaneRuntimeCleanup(paneId, () => {
    runtime?.dispose()
    if (runtimes.get(paneId) === runtime) runtimes.delete(paneId)
  })
  return runtime
}

export function getExistingLocalTerminalRuntime(paneId: string): LocalTerminalRuntime | undefined {
  return runtimes.get(paneId)
}

/** Test helper; production cleanup is registered with paneRuntimeRegistry. */
export function clearLocalTerminalRuntimes(): void {
  for (const runtime of runtimes.values()) runtime.dispose()
  runtimes.clear()
}
