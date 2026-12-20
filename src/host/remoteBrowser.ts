import { createHash, randomUUID } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { safeBrowserUrl } from '../shared/browserAddress.js'
import {
  browserCredentialOrigin,
  type BrowserClearCategory,
  type BrowserCookieRecord,
  type BrowserCredentialSummary,
  type BrowserDialogState,
  type BrowserFramePayload,
  type BrowserHistoryEntry,
  type BrowserLoginCandidate,
  type BrowserStreamEvent,
  type BrowserViewState,
} from '../shared/browser.js'
import { BrowserProfileStore } from './browserStore.js'
import { defaultBrowserVaultKeyProvider, type BrowserVaultKeyProvider } from './vaultKey.js'

const DEFAULT_WIDTH = 1024
const DEFAULT_HEIGHT = 720
const MIN_VIEWPORT = 80
const MAX_VIEWPORT = 4096
const MAX_INPUT_BATCH = 500
const SCREENCAST_QUALITY = 68
const MAX_LOG_LENGTH = 12_000

interface SocketLike {
  send(data: string): void
  close(): void
  addEventListener(type: string, listener: (event: unknown) => void, options?: { once?: boolean }): void
  removeEventListener(type: string, listener: (event: unknown) => void): void
}

interface CdpMessage {
  id?: number
  method?: string
  params?: Record<string, unknown>
  result?: Record<string, unknown>
  error?: { code?: number; message?: string }
  sessionId?: string
}

interface PendingCall {
  resolve(value: Record<string, unknown>): void
  reject(error: Error): void
}

class CdpClient {
  closed = false
  onEvent: ((message: CdpMessage) => void) | undefined
  onClose: (() => void) | undefined
  private nextId = 1
  private readonly pending = new Map<number, PendingCall>()

  private constructor(private readonly socket: SocketLike) {
    socket.addEventListener('message', (event) => {
      let message: CdpMessage
      try {
        message = JSON.parse(String((event as { data?: unknown }).data ?? '')) as CdpMessage
      } catch {
        return
      }
      if (typeof message.id === 'number') {
        const pending = this.pending.get(message.id)
        if (!pending) return
        this.pending.delete(message.id)
        if (message.error) pending.reject(new Error(message.error.message || 'Chromium CDP 请求失败'))
        else pending.resolve(message.result ?? {})
      } else if (message.method) {
        this.onEvent?.(message)
      }
    })
    socket.addEventListener('close', () => {
      if (this.closed) return
      this.closed = true
      for (const pending of this.pending.values()) pending.reject(new Error('Chromium CDP 连接已关闭'))
      this.pending.clear()
      this.onClose?.()
    })
  }

  static async connect(url: string): Promise<CdpClient> {
    const Constructor = (globalThis as unknown as {
      WebSocket?: new (address: string) => SocketLike
    }).WebSocket
    if (!Constructor) throw new Error('当前 Node 运行时不支持 WebSocket。')
    const socket = new Constructor(url)
    await new Promise<void>((resolvePromise, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        reject(new Error('连接 Microsoft Edge 的调试通道超时。'))
      }, 15_000)
      socket.addEventListener('open', () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolvePromise()
      }, { once: true })
      socket.addEventListener('error', () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(new Error('无法连接 Microsoft Edge 的调试通道。'))
      }, { once: true })
    })
    return new CdpClient(socket)
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new Error('Chromium 调试连接已关闭。'))
    const id = this.nextId++
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { resolve: resolvePromise, reject })
      try {
        this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
      } catch (error) {
        this.pending.delete(id)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    for (const pending of this.pending.values()) pending.reject(new Error('Chromium 调试连接已关闭。'))
    this.pending.clear()
    try { this.socket.close() } catch { /* already gone */ }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}

async function waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  await Promise.race([
    new Promise<void>((resolvePromise) => child.once('exit', () => resolvePromise())),
    sleep(timeoutMs),
  ])
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringField(value: unknown, name: string, max = 8_192): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    throw new Error(`${name} 无效。`)
  }
  return value
}

function paneIdField(value: unknown): string {
  const id = stringField(value, '浏览器窗口标识', 200)
  if (/[\u0000-\u001f\u007f]/.test(id)) throw new Error('浏览器窗口标识无效。')
  return id
}

function viewportNumber(value: unknown, fallback: number, name: string): number {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${name} 无效。`)
  return Math.max(MIN_VIEWPORT, Math.min(MAX_VIEWPORT, Math.round(value)))
}

function numberField(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function modifierFields(fields: Record<string, unknown>): Record<string, unknown> {
  return {
    modifiers: Number.isInteger(fields.modifiers) ? Number(fields.modifiers) : 0,
  }
}

function cookieId(cookie: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify([
    cookie.name,
    cookie.domain,
    cookie.path,
    cookie.partitionKey ?? null,
  ])).digest('hex').slice(0, 20)
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export interface RemoteBrowserOptions {
  stateDir: string
  executable?: string
  vaultKeys?: BrowserVaultKeyProvider
  extraArgs?: string[]
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
}

export interface BrowserExecutableInfo {
  path: string
  label: string
}

export function findBrowserExecutable(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): BrowserExecutableInfo | undefined {
  const candidates: Array<{ path: string; label: string }> = []
  if (env.AWS_BROWSER_EXECUTABLE) {
    candidates.push({ path: env.AWS_BROWSER_EXECUTABLE, label: 'Chromium' })
  }
  const home = env.HOME || homedir()
  if (platform === 'darwin') {
    candidates.push(
      { path: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', label: 'Microsoft Edge' },
      { path: join(home, 'Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'), label: 'Microsoft Edge' },
      { path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', label: 'Google Chrome' },
      { path: join(home, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'), label: 'Google Chrome' },
      { path: '/Applications/Chromium.app/Contents/MacOS/Chromium', label: 'Chromium' },
    )
  } else if (platform === 'win32') {
    const roots = [env['PROGRAMFILES(X86)'], env.PROGRAMFILES, env.LOCALAPPDATA].filter((value): value is string => Boolean(value))
    for (const root of roots) {
      candidates.push(
        { path: join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), label: 'Microsoft Edge' },
        { path: join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'), label: 'Google Chrome' },
      )
    }
  } else {
    for (const [path, label] of [
      ['/usr/bin/microsoft-edge', 'Microsoft Edge'],
      ['/usr/bin/microsoft-edge-stable', 'Microsoft Edge'],
      ['/usr/bin/google-chrome', 'Google Chrome'],
      ['/usr/bin/google-chrome-stable', 'Google Chrome'],
      ['/usr/bin/chromium', 'Chromium'],
    ] as const) candidates.push({ path, label })
  }
  return candidates.find((candidate) => existsSync(candidate.path))
}

interface PageRecord {
  paneId: string
  targetId: string
  sessionId: string
  mainFrameId: string
  state: BrowserViewState
  viewport: { width: number; height: number }
  lastFrame?: BrowserFramePayload
  currentVisitId?: string
  navigationRevision: number
  initialHistoryCleared: boolean
  userAgent?: string
}

interface BrowserSubscriber {
  send(event: BrowserStreamEvent): void
  close(): void
}

interface CapturedLogin {
  paneId: string
  origin: string
  username: string
  password: string
  expiresAt: number
}

/** Owns the independent Edge/Chromium process and the local browser data. */
export class RemoteBrowserManager {
  readonly store: BrowserProfileStore
  readonly dataDirectory: string
  readonly profileDirectory: string
  private readonly options: RemoteBrowserOptions
  private readonly env: NodeJS.ProcessEnv
  private readonly platform: NodeJS.Platform
  private child: ChildProcess | null = null
  private client: CdpClient | null = null
  private launching: Promise<CdpClient> | null = null
  private alive = false
  private closing = false
  private disposed = false
  private executableLabel = ''
  private stderrTail = ''
  private readonly pages = new Map<string, PageRecord>()
  private readonly byTarget = new Map<string, PageRecord>()
  private readonly bySession = new Map<string, PageRecord>()
  private readonly opening = new Map<string, Promise<PageRecord>>()
  private readonly subscribers = new Map<string, Set<BrowserSubscriber>>()
  private readonly candidates = new Map<string, CapturedLogin>()
  private readonly cookiesById = new Map<string, Record<string, unknown>>()

  constructor(options: RemoteBrowserOptions) {
    this.options = options
    this.env = options.env ?? process.env
    this.platform = options.platform ?? process.platform
    this.dataDirectory = resolve(options.stateDir, 'browser')
    this.profileDirectory = join(this.dataDirectory, 'profile')
    this.store = new BrowserProfileStore(
      this.dataDirectory,
      options.vaultKeys ?? defaultBrowserVaultKeyProvider(this.dataDirectory),
    )
  }

  private defaultState(engine = this.executableLabel || 'Chromium'): BrowserViewState {
    return {
      status: 'starting',
      engine,
      url: '',
      title: '',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      error: null,
      dialog: null,
    }
  }

  private pageState(page: PageRecord): BrowserViewState {
    return {
      ...page.state,
      dialog: page.state.dialog ? { ...page.state.dialog } : null,
    }
  }

  private broadcast(paneId: string, event: BrowserStreamEvent): void {
    const subscribers = this.subscribers.get(paneId)
    if (!subscribers) return
    for (const subscriber of [...subscribers]) {
      try {
        subscriber.send(event)
      } catch {
        // The transport cleans up its own subscription on close.
      }
    }
  }

  private broadcastState(page: PageRecord): void {
    this.broadcast(page.paneId, { type: 'state', state: this.pageState(page) })
  }

  private patchState(page: PageRecord, patch: Partial<BrowserViewState>): void {
    const next = { ...page.state, ...patch }
    const keys = Object.keys(patch) as Array<keyof BrowserViewState>
    let changed = false
    for (const key of keys) {
      if (page.state[key] !== next[key]) {
        changed = true
        break
      }
    }
    if (!changed) return
    page.state = next
    this.broadcastState(page)
  }

  subscribeBrowser(paneId: unknown, send: (event: BrowserStreamEvent) => void, close: () => void): () => void {
    const id = paneIdField(paneId)
    const page = this.pages.get(id)
    if (!page) throw new Error('浏览器窗口尚未打开。')
    const subscriber: BrowserSubscriber = { send, close }
    let subscribers = this.subscribers.get(id)
    if (!subscribers) {
      subscribers = new Set()
      this.subscribers.set(id, subscribers)
    }
    subscribers.add(subscriber)
    send({ type: 'state', state: this.pageState(page) })
    if (page.lastFrame) send({ type: 'frame', frame: { ...page.lastFrame } })
    return () => {
      const current = this.subscribers.get(id)
      if (!current) return
      current.delete(subscriber)
      if (current.size === 0) this.subscribers.delete(id)
    }
  }

  private pageFor(paneId: unknown): PageRecord {
    const id = paneIdField(paneId)
    const page = this.pages.get(id)
    if (!page) throw new Error('浏览器窗口尚未打开。')
    return page
  }

  private async ensureClient(): Promise<CdpClient> {
    if (this.disposed) throw new Error('本地浏览器已随工作台插件卸载。')
    if (this.client && !this.client.closed && this.alive) return this.client
    if (!this.launching) {
      this.launching = this.launch().finally(() => { this.launching = null })
    }
    return this.launching
  }

  private async executable(): Promise<BrowserExecutableInfo> {
    if (this.options.executable) {
      if (!existsSync(this.options.executable)) throw new Error('指定的本地浏览器可直接执行文件不存在。')
      return { path: this.options.executable, label: 'Chromium' }
    }
    const located = findBrowserExecutable(this.platform, this.env)
    if (!located) {
      throw new Error('未找到 Microsoft Edge 或兼容 Chromium 浏览器。内嵌本地浏览器需要先安装 Edge。')
    }
    return located
  }

  private async launch(): Promise<CdpClient> {
    const executable = await this.executable()
    this.executableLabel = executable.label
    await mkdir(this.profileDirectory, { recursive: true, mode: 0o700 })
    const args = [
      '--headless=new',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${this.profileDirectory}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-crash-reporter',
      '--disable-sync',
      '--disable-background-networking',
      '--no-service-autorun',
      '--disable-component-update',
      '--window-size=1280,900',
      ...(this.options.extraArgs ?? []),
    ]
    // Only an explicit development/test environment removes the renderer
    // sandbox. Production launches keep Edge's native browser sandbox.
    if (this.env.AWS_BROWSER_NO_SANDBOX === '1') args.unshift('--no-sandbox')
    args.push('about:blank')
    const child = spawn(executable.path, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: this.env,
      windowsHide: true,
    })
    this.child = child
    this.stderrTail = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-MAX_LOG_LENGTH)
    })
    child.once('exit', (code, signal) => {
      if (this.child === child) this.handleDisconnected(`Microsoft Edge 进程已退出（${signal ?? code ?? '未知'}）。`)
    })
    const endpoint = await new Promise<string>((resolveEndpoint, reject) => {
      let settled = false
      let buffer = ''
      const finish = (error: Error | null, value?: string): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        child.stderr?.removeListener('data', onData)
        if (error) reject(error)
        else resolveEndpoint(value!)
      }
      const onData = (chunk: string): void => {
        buffer = (buffer + chunk).slice(-MAX_LOG_LENGTH)
        const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(buffer)
        if (match) finish(null, match[1])
      }
      const timer = setTimeout(() => finish(new Error('启动 Microsoft Edge 的本地调试通道超时。')), 20_000)
      child.stderr?.on('data', onData)
      child.once('error', (error) => finish(new Error(`无法启动 Microsoft Edge：${error.message}`)))
      child.once('exit', (code, signal) => {
        const sandbox = /sandbox initialization failed|failed to initialize sandbox/i.test(buffer + this.stderrTail)
        finish(new Error(sandbox
          ? 'Microsoft Edge 的浏览器沙箱无法在此进程环境中启动。'
          : `Microsoft Edge 在启动时退出（${signal ?? code ?? '未知'}）。${this.stderrTail.trim().slice(-300)}`))
      })
    })
    const client = await CdpClient.connect(endpoint)
    this.client = client
    this.alive = true
    client.onEvent = (message) => this.handleCdpMessage(message)
    client.onClose = () => this.handleDisconnected('Microsoft Edge 的本地调试连接已断开。')
    try {
      const version = await client.send('Browser.getVersion')
      const product = typeof version.product === 'string' ? version.product : ''
      if (product.startsWith('Edg/')) this.executableLabel = `Microsoft Edge ${product.slice(4)}`
      else if (product.startsWith('Chrome/')) this.executableLabel = `Google Chrome ${product.slice(7)}`
      else if (product) this.executableLabel = product
      // The first browser milestone is for interactive pages, not a download
      // manager. Deny through Chromium so a link cannot silently write files.
      await client.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => undefined)
      await client.send('Target.setDiscoverTargets', { discover: true })
      return client
    } catch (error) {
      client.close()
      this.client = null
      this.alive = false
      child.kill('SIGTERM')
      throw error
    }
  }

  private handleDisconnected(message: string): void {
    if (this.closing || this.disposed) return
    if (!this.alive && !this.client) return
    this.alive = false
    this.client = null
    for (const page of this.pages.values()) {
      if (page.state.status === 'failed') continue
      page.state = {
        ...page.state,
        status: 'failed',
        loading: false,
        error: message,
        dialog: null,
      }
      this.broadcastState(page)
    }
  }

  private forgetPage(page: PageRecord): void {
    this.pages.delete(page.paneId)
    if (this.byTarget.get(page.targetId) === page) this.byTarget.delete(page.targetId)
    if (this.bySession.get(page.sessionId) === page) this.bySession.delete(page.sessionId)
    for (const [id, candidate] of this.candidates) {
      if (candidate.paneId === page.paneId) this.candidates.delete(id)
    }
  }

  private async getOrCreatePage(paneId: string, url: string | undefined, width: number, height: number): Promise<PageRecord> {
    const existing = this.pages.get(paneId)
    if (existing && existing.state.status !== 'failed') return existing
    if (existing) this.forgetPage(existing)
    const inFlight = this.opening.get(paneId)
    if (inFlight) return inFlight
    const opening = this.createPage(paneId, url, width, height).finally(() => { this.opening.delete(paneId) })
    this.opening.set(paneId, opening)
    return opening
  }

  private async createPage(paneId: string, url: string | undefined, width: number, height: number): Promise<PageRecord> {
    const client = await this.ensureClient()
    let targetId: string | undefined
    try {
      const created = await client.send('Target.createTarget', { url: 'about:blank', background: false })
      targetId = typeof created.targetId === 'string' ? created.targetId : undefined
      if (!targetId) throw new Error('Microsoft Edge 未返回新的页面目标。')
      const attached = await client.send('Target.attachToTarget', { targetId, flatten: true })
      const sessionId = typeof attached.sessionId === 'string' ? attached.sessionId : undefined
      if (!sessionId) throw new Error('无法连接 Microsoft Edge 的新页面。')
      const page: PageRecord = {
        paneId,
        targetId,
        sessionId,
        mainFrameId: '',
        state: this.defaultState(this.executableLabel || 'Chromium'),
        viewport: { width, height },
        navigationRevision: 0,
        initialHistoryCleared: false,
      }
      this.pages.set(paneId, page)
      this.byTarget.set(targetId, page)
      this.bySession.set(sessionId, page)
      await client.send('Page.enable', {}, sessionId)
      await client.send('Runtime.enable', {}, sessionId)
      const tree = await client.send('Page.getFrameTree', {}, sessionId)
      const frame = isRecord(tree.frameTree) && isRecord(tree.frameTree.frame) ? tree.frameTree.frame : undefined
      page.mainFrameId = typeof frame?.id === 'string' ? frame.id : ''
      await this.applyViewport(page, width, height)
      await client.send('Page.startScreencast', {
        format: 'jpeg',
        quality: SCREENCAST_QUALITY,
        maxWidth: width,
        maxHeight: height,
        everyNthFrame: 1,
      }, sessionId)
      page.state = { ...page.state, status: 'ready' }
      const initial = await this.evaluate(page, `JSON.stringify({title: document.title, url: location.href})`).catch(() => undefined)
      if (typeof initial === 'string') {
        try {
          const observed = JSON.parse(initial) as { title?: unknown; url?: unknown }
          if (typeof observed.title === 'string') page.state.title = observed.title
          const observedUrl = safeBrowserUrl(observed.url)
          if (observedUrl) page.state.url = observedUrl
        } catch { /* about:blank and error documents need no initial metadata */ }
      }
      this.broadcastState(page)
      if (url) await this.navigatePage(page, url)
      return page
    } catch (error) {
      const placeholder = [...this.pages.values()].find((candidate) => candidate.paneId === paneId && candidate.targetId === targetId)
      if (placeholder) this.forgetPage(placeholder)
      if (targetId) await client.send('Target.closeTarget', { targetId }).catch(() => undefined)
      throw error
    }
  }

  private async applyViewport(page: PageRecord, width: number, height: number): Promise<void> {
    const client = this.client
    if (!client) return
    await client.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
      screenWidth: width,
      screenHeight: height,
    }, page.sessionId)
  }

  private async evaluate(page: PageRecord, expression: string, awaitPromise = false): Promise<unknown> {
    const client = this.client
    if (!client) throw new Error('浏览器引擎尚未就绪。')
    const result = await client.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
    }, page.sessionId)
    if (isRecord(result) && isRecord(result.exceptionDetails)) throw new Error('页面脚本执行失败。')
    return isRecord(result) && isRecord(result.result) ? result.result.value : undefined
  }

  async openBrowser(body: Record<string, unknown>): Promise<BrowserViewState> {
    const paneId = paneIdField(body.paneId)
    const width = viewportNumber(body.width, DEFAULT_WIDTH, '宽度')
    const height = viewportNumber(body.height, DEFAULT_HEIGHT, '高度')
    let url: string | undefined
    if (body.url !== undefined) {
      url = safeBrowserUrl(body.url)
      if (!url) throw new Error('浏览器只能打开 HTTP 或 HTTPS 网址。')
    }
    const page = await this.getOrCreatePage(paneId, url, width, height)
    return this.pageState(page)
  }

  getBrowserState(paneId: string): BrowserViewState {
    return this.pageState(this.pageFor(paneId))
  }

  private async navigatePage(page: PageRecord, url: string): Promise<BrowserViewState> {
    const client = this.client
    if (!client) throw new Error('浏览器引擎尚未就绪。')
    this.patchState(page, { loading: true, error: null, dialog: null })
    try {
      await client.send('Page.navigate', { url }, page.sessionId)
      return this.pageState(page)
    } catch (error) {
      this.patchState(page, { loading: false, error: error instanceof Error ? error.message : String(error) })
      throw error
    }
  }

  async navigateBrowser(body: Record<string, unknown>): Promise<BrowserViewState> {
    const page = this.pageFor(body.paneId)
    const url = safeBrowserUrl(body.url)
    if (!url) throw new Error('只能打开 HTTP 或 HTTPS 网址。')
    return this.navigatePage(page, url)
  }

  async reloadBrowser(body: Record<string, unknown>): Promise<BrowserViewState> {
    const page = this.pageFor(body.paneId)
    const client = this.client
    if (!client) throw new Error('浏览器引擎尚未就绪。')
    this.patchState(page, { loading: true, error: null, dialog: null })
    await client.send('Page.reload', { ignoreCache: false }, page.sessionId)
    return this.pageState(page)
  }

  async historyStep(paneId: unknown, direction: -1 | 1): Promise<BrowserViewState> {
    const page = this.pageFor(paneId)
    const client = this.client
    if (!client) throw new Error('浏览器引擎尚未就绪。')
    const history = await client.send('Page.getNavigationHistory', {}, page.sessionId)
    const index = typeof history.currentIndex === 'number' ? history.currentIndex : -1
    const entries = Array.isArray(history.entries) ? history.entries : []
    const next = entries[index + direction]
    if (index < 0 || !isRecord(next) || typeof next.id !== 'number') return this.pageState(page)
    await client.send('Page.navigateToHistoryEntry', { entryId: next.id }, page.sessionId)
    return this.pageState(page)
  }

  async resizeBrowser(body: Record<string, unknown>): Promise<{ resized: true }> {
    const page = this.pageFor(body.paneId)
    const width = viewportNumber(body.width, page.viewport.width, '宽度')
    const height = viewportNumber(body.height, page.viewport.height, '高度')
    if (page.viewport.width === width && page.viewport.height === height) return { resized: true }
    page.viewport = { width, height }
    await this.applyViewport(page, width, height)
    return { resized: true }
  }

  async answerDialog(body: Record<string, unknown>): Promise<{ answered: true }> {
    const page = this.pageFor(body.paneId)
    if (typeof body.accept !== 'boolean') throw new Error('对话框操作无效。')
    const client = this.client
    if (!client) throw new Error('浏览器引擎尚未就绪。')
    await client.send('Page.handleJavaScriptDialog', {
      accept: body.accept,
      ...(typeof body.promptText === 'string' ? { promptText: body.promptText.slice(0, 4_096) } : {}),
    }, page.sessionId)
    this.patchState(page, { dialog: null })
    return { answered: true }
  }

  async inputBrowser(body: Record<string, unknown>): Promise<{ sent: true }> {
    const page = this.pageFor(body.paneId)
    if (!Array.isArray(body.events) || body.events.length > MAX_INPUT_BATCH) throw new Error('输入事件无效。')
    for (const event of body.events) await this.sendInput(page, event)
    return { sent: true }
  }

  private async sendInput(page: PageRecord, raw: unknown): Promise<void> {
    if (!isRecord(raw)) throw new Error('输入事件无效。')
    const client = this.client
    if (!client) throw new Error('浏览器引擎尚未就绪。')
    if (raw.kind === 'mouse') {
      const type = raw.type
      if (type !== 'mouseMoved' && type !== 'mousePressed' && type !== 'mouseReleased' && type !== 'mouseWheel') {
        throw new Error('鼠标事件无效。')
      }
      const x = finiteNumber(raw.x)
      const y = finiteNumber(raw.y)
      if (x === undefined || y === undefined) throw new Error('鼠标坐标无效。')
      const button = raw.button
      if (button !== undefined && !['none', 'left', 'middle', 'right', 'back', 'forward'].includes(String(button))) {
        throw new Error('鼠标按键无效。')
      }
      await client.send('Input.dispatchMouseEvent', {
        type, x, y, ...modifierFields(raw),
        ...(button !== undefined ? { button } : {}),
        ...(typeof raw.buttons === 'number' ? { buttons: raw.buttons } : {}),
        ...(typeof raw.clickCount === 'number' ? { clickCount: raw.clickCount } : {}),
        ...(typeof raw.deltaX === 'number' ? { deltaX: raw.deltaX } : {}),
        ...(typeof raw.deltaY === 'number' ? { deltaY: raw.deltaY } : {}),
      }, page.sessionId)
      return
    }
    if (raw.kind === 'key') {
      const type = raw.type
      if (type !== 'keyDown' && type !== 'rawKeyDown' && type !== 'keyUp') throw new Error('键盘事件无效。')
      const key = typeof raw.key === 'string' ? raw.key.slice(0, 200) : ''
      const code = typeof raw.code === 'string' ? raw.code.slice(0, 200) : ''
      if (!key && !code) throw new Error('键盘事件无效。')
      await client.send('Input.dispatchKeyEvent', {
        type,
        key,
        code,
        ...modifierFields(raw),
        ...(typeof raw.text === 'string' ? { text: raw.text.slice(0, 256) } : {}),
        ...(typeof raw.unmodifiedText === 'string' ? { unmodifiedText: raw.unmodifiedText.slice(0, 256) } : {}),
        ...(typeof raw.windowsVirtualKeyCode === 'number' ? { windowsVirtualKeyCode: raw.windowsVirtualKeyCode } : {}),
        ...(typeof raw.nativeVirtualKeyCode === 'number' ? { nativeVirtualKeyCode: raw.nativeVirtualKeyCode } : {}),
        ...(typeof raw.autoRepeat === 'boolean' ? { autoRepeat: raw.autoRepeat } : {}),
        ...(typeof raw.location === 'number' ? { location: raw.location } : {}),
        ...(typeof raw.isKeypad === 'boolean' ? { isKeypad: raw.isKeypad } : {}),
      } as Record<string, unknown>, page.sessionId)
      return
    }
    if (raw.kind === 'text') {
      if (typeof raw.text !== 'string' || raw.text.length > 200_000) throw new Error('文本输入无效。')
      await client.send('Input.insertText', { text: raw.text }, page.sessionId)
      return
    }
    if (raw.kind === 'composition' || raw.kind === 'composition-clear') {
      const text = raw.kind === 'composition' && typeof raw.text === 'string' ? raw.text.slice(0, 20_000) : ''
      const start = typeof raw.selectionStart === 'number' ? raw.selectionStart : text.length
      const end = typeof raw.selectionEnd === 'number' ? raw.selectionEnd : text.length
      await client.send('Input.imeSetComposition', {
        text,
        selectionStart: Math.max(0, Math.min(text.length, start)),
        selectionEnd: Math.max(0, Math.min(text.length, end)),
      }, page.sessionId)
      return
    }
    throw new Error('未知的输入事件。')
  }

  async closeBrowser(body: Record<string, unknown>): Promise<{ closed: true }> {
    const paneId = paneIdField(body.paneId)
    const inFlight = this.opening.get(paneId)
    if (inFlight) await inFlight.catch(() => undefined)
    const page = this.pages.get(paneId)
    if (page) {
      this.forgetPage(page)
      if (this.client && !this.client.closed) {
        await this.client.send('Target.closeTarget', { targetId: page.targetId }).catch(() => undefined)
      }
    }
    return { closed: true }
  }

  /* ---------- Password vault and on-demand form helpers ---------- */

  async captureLogin(body: Record<string, unknown>): Promise<BrowserLoginCandidate> {
    const page = this.pageFor(body.paneId)
    const origin = browserCredentialOrigin(page.state.url)
    if (!origin) throw new Error('只能在 HTTPS 或本机回环 HTTP 页面保存登录。')
    const expression = `(() => {
      const candidates = [...document.querySelectorAll('input')].filter((input) => input.type === 'password' && !input.disabled && !input.readOnly);
      const passwordInput = candidates.find((input) => input.value.length > 0) || candidates.find((input) => {
        const style = getComputedStyle(input);
        return style.display !== 'none' && style.visibility !== 'hidden';
      });
      if (!passwordInput || passwordInput.value.length === 0) return JSON.stringify(null);
      const inputs = [...document.querySelectorAll('input')];
      const position = inputs.indexOf(passwordInput);
      let username = '';
      for (let index = position - 1; index >= 0; index -= 1) {
        const input = inputs[index];
        if (['text', 'email', 'tel', 'username', 'number'].includes(input.type) && input.value.length > 0) {
          username = input.value;
          break;
        }
      }
      return JSON.stringify({ origin: location.origin, username, password: passwordInput.value, pageUrl: location.href });
    })()`
    const raw = await this.evaluate(page, expression).catch(() => undefined)
    if (typeof raw !== 'string') throw new Error('无法读取当前页面的登录表单。')
    let captured: unknown
    try { captured = JSON.parse(raw) } catch { captured = undefined }
    if (!isRecord(captured) || typeof captured.password !== 'string' || captured.password.length === 0) {
      throw new Error('当前页面没有找到已经输入密码的登录表单。')
    }
    const observedOrigin = typeof captured.pageUrl === 'string' ? browserCredentialOrigin(captured.pageUrl) : null
    if (observedOrigin !== origin || captured.origin !== origin) {
      throw new Error('页面来源已经变化，请重新确认当前网站。')
    }
    const token = randomUUID()
    this.pruneCandidates()
    this.candidates.set(token, {
      paneId: page.paneId,
      origin,
      username: typeof captured.username === 'string' ? captured.username.trim().slice(0, 500) : '',
      password: captured.password,
      expiresAt: Date.now() + 5 * 60_000,
    })
    return {
      token,
      origin,
      username: typeof captured.username === 'string' ? captured.username.trim().slice(0, 500) : '',
    }
  }

  private pruneCandidates(): void {
    const now = Date.now()
    for (const [token, candidate] of this.candidates) if (candidate.expiresAt < now) this.candidates.delete(token)
  }

  async saveCapturedLogin(body: Record<string, unknown>): Promise<BrowserCredentialSummary | null> {
    const token = stringField(body.token, '登录信息令牌', 200)
    const candidate = this.candidates.get(token)
    this.candidates.delete(token)
    if (!candidate || candidate.expiresAt < Date.now()) throw new Error('待确认的登录信息已经过期。')
    if (body.save === false) return null
    if (body.save !== true) throw new Error('请确认是否保存登录信息。')
    return this.store.saveCredential({
      origin: candidate.origin,
      username: candidate.username,
      password: candidate.password,
    })
  }

  async fillCredential(body: Record<string, unknown>): Promise<{ filled: true }> {
    const page = this.pageFor(body.paneId)
    const id = stringField(body.credentialId, '密码记录', 200)
    const secret = await this.store.revealCredential(id)
    if (!secret) throw new Error('找不到这条密码记录。')
    const origin = browserCredentialOrigin(page.state.url)
    if (!origin || origin !== secret.origin) throw new Error('密码记录与当前网站来源不匹配，已拒绝填充。')
    const actualUrl = await this.evaluate(page, 'location.href')
    if (typeof actualUrl !== 'string' || browserCredentialOrigin(actualUrl) !== origin) {
      throw new Error('当前顶层页面的来源与密码记录不一致，已拒绝填充。')
    }
    if (page.state.dialog) throw new Error('请先处理页面对话框。')
    const expression = `(() => {
      const inputs = [...document.querySelectorAll('input')];
      const passwordInput = inputs.find((input) => input.type === 'password' && !input.disabled && !input.readOnly);
      if (!passwordInput) return false;
      const position = inputs.indexOf(passwordInput);
      let usernameInput = inputs.find((input) => input.autocomplete === 'username' && ['text', 'email', 'tel'].includes(input.type));
      if (!usernameInput) {
        for (let index = position - 1; index >= 0; index -= 1) {
          const input = inputs[index];
          if (['text', 'email', 'tel'].includes(input.type) && !input.disabled && !input.readOnly) { usernameInput = input; break; }
        }
      }
      const setValue = (input, value) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      };
      if (usernameInput) setValue(usernameInput, ${JSON.stringify(secret.username)});
      setValue(passwordInput, ${JSON.stringify(secret.password)});
      passwordInput.focus();
      return true;
    })()`
    const filled = await this.evaluate(page, expression)
    if (filled !== true) throw new Error('当前页面没有可填充的密码输入框。')
    return { filled: true }
  }

  async addCredential(body: Record<string, unknown>): Promise<BrowserCredentialSummary> {
    return this.store.saveCredential({
      ...(typeof body.id === 'string' && body.id ? { id: body.id } : {}),
      origin: stringField(body.origin, '网站来源', 1_000),
      username: typeof body.username === 'string' ? body.username : '',
      password: stringField(body.password, '密码', 16_384),
    })
  }

  async readCredential(body: Record<string, unknown>): Promise<{ id: string; origin: string; username: string; password: string } | null> {
    const id = stringField(body.id, '密码记录', 200)
    const found = await this.store.revealCredential(id)
    if (!found) return null
    return { id: found.id, origin: found.origin, username: found.username, password: found.password }
  }

  /* ---------- Cookie and history commands are below ---------- */

  private handleCdpMessage(message: CdpMessage): void {
    const method = message.method
    if (!method) return
    const params = message.params ?? {}
    if (method.startsWith('Target.')) {
      this.handleTargetMessage(method, params)
      return
    }
    if (!message.sessionId) return
    const page = this.bySession.get(message.sessionId)
    if (!page) return
    this.handlePageMessage(page, method, params)
  }

  private handleTargetMessage(method: string, params: Record<string, unknown>): void {
    if (method === 'Target.targetInfoChanged') {
      const info = params.targetInfo
      if (!isRecord(info) || typeof info.targetId !== 'string') return
      const page = this.byTarget.get(info.targetId)
      if (!page) return
      const title = typeof info.title === 'string' ? info.title.slice(0, 500) : ''
      if (title && page.state.title !== title) {
        this.patchState(page, { title })
        if (page.currentVisitId) {
          void this.store.updateVisitTitle(page.currentVisitId, title).catch((error: unknown) => {
            console.warn('[agent-work-studio] Could not update browser history title:', error instanceof Error ? error.message : error)
          })
        }
      }
      return
    }
    if (method === 'Target.targetCreated') {
      const info = params.targetInfo
      if (!isRecord(info) || info.type !== 'page' || typeof info.targetId !== 'string' || typeof info.openerId !== 'string') return
      const opener = this.byTarget.get(info.openerId)
      if (!opener || this.byTarget.has(info.targetId)) return
      const url = safeBrowserUrl(info.url)
      if (!url) return
      this.broadcast(opener.paneId, { type: 'popup', url })
      void this.client?.send('Target.closeTarget', { targetId: info.targetId }).catch(() => undefined)
      return
    }
    if (method === 'Target.targetDestroyed') {
      if (typeof params.targetId !== 'string') return
      const page = this.byTarget.get(params.targetId)
      if (!page) return
      this.patchState(page, {
        status: 'failed',
        loading: false,
        error: '浏览器页面已被关闭。',
        dialog: null,
      })
      return
    }
    if (method === 'Target.targetCrashed') {
      if (typeof params.targetId !== 'string') return
      const page = this.byTarget.get(params.targetId)
      if (!page) return
      this.patchState(page, {
        status: 'failed',
        loading: false,
        error: '网页进程意外退出。',
        dialog: null,
      })
    }
  }

  private handlePageMessage(page: PageRecord, method: string, params: Record<string, unknown>): void {
    if (method === 'Page.screencastFrame') {
      if (typeof params.data !== 'string' || !this.pages.has(page.paneId)) return
      const metadata = isRecord(params.metadata) ? params.metadata : {}
      const frame: BrowserFramePayload = {
        data: params.data,
        width: Math.max(1, Math.round(numberField(metadata.deviceWidth, page.viewport.width))),
        height: Math.max(1, Math.round(numberField(metadata.deviceHeight, page.viewport.height))),
      }
      page.lastFrame = frame
      this.broadcast(page.paneId, { type: 'frame', frame: { ...frame } })
      if (typeof params.sessionId === 'string' || typeof params.sessionId === 'number') {
        void this.client?.send('Page.screencastFrameAck', { sessionId: params.sessionId }, page.sessionId)
          .catch(() => undefined)
      }
      return
    }
    if (method === 'Page.frameNavigated') {
      const frame = params.frame
      if (!isRecord(frame) || typeof frame.url !== 'string' || typeof frame.id !== 'string') return
      if (frame.parentId !== undefined && frame.id !== page.mainFrameId) return
      if (!page.mainFrameId) page.mainFrameId = frame.id
      const url = safeBrowserUrl(frame.url)
      if (url) {
        this.committedNavigation(page, url)
      } else if (frame.url.startsWith('chrome-error://')) {
        this.patchState(page, { loading: false, error: page.state.error ?? '网页加载失败。' })
      }
      return
    }
    if (method === 'Page.navigatedWithinDocument') {
      if (params.frameId !== page.mainFrameId || typeof params.url !== 'string') return
      const url = safeBrowserUrl(params.url)
      if (url) this.committedNavigation(page, url)
      return
    }
    if (method === 'Page.frameStartedLoading') {
      if (params.frameId !== page.mainFrameId) return
      this.patchState(page, { loading: true, error: null })
      return
    }
    if (method === 'Page.frameStoppedLoading') {
      if (params.frameId !== page.mainFrameId) return
      this.patchState(page, { loading: false })
      void this.refreshPageMeta(page)
      return
    }
    if (method === 'Page.loadEventFired') {
      this.patchState(page, { loading: false })
      void this.refreshPageMeta(page)
      return
    }
    if (method === 'Page.loadingFailed') {
      if (params.frameId !== page.mainFrameId || params.canceled === true) return
      const errorText = typeof params.errorText === 'string' ? params.errorText : '网络错误'
      this.patchState(page, { loading: false, error: `网页加载失败：${errorText}`, dialog: null })
      return
    }
    if (method === 'Page.javascriptDialogOpening') {
      const type = params.type
      if (type !== 'alert' && type !== 'confirm' && type !== 'prompt' && type !== 'beforeunload') return
      const dialog: BrowserDialogState = {
        type,
        message: typeof params.message === 'string' ? params.message.slice(0, 2_000) : '',
        ...(typeof params.defaultPrompt === 'string' ? { defaultPrompt: params.defaultPrompt.slice(0, 1_000) } : {}),
      }
      this.patchState(page, { dialog })
      return
    }
    if (method === 'Page.javascriptDialogClosed') {
      this.patchState(page, { dialog: null })
      return
    }
    if (method === 'Inspector.targetCrashed') {
      this.patchState(page, {
        status: 'failed',
        loading: false,
        error: '网页进程意外退出。',
        dialog: null,
      })
    }
  }

  private committedNavigation(page: PageRecord, url: string): void {
    if (!this.pages.has(page.paneId)) return
    const changed = page.state.url !== url
    const revision = ++page.navigationRevision
    if (changed) page.currentVisitId = undefined
    this.patchState(page, {
      url,
      ...(changed ? { title: '' } : {}),
      error: null,
      dialog: null,
      loading: true,
    })
    const recordTitle = changed ? '' : page.state.title
    void this.store.recordVisit(url, recordTitle).then((entry) => {
      if (!entry || page.navigationRevision !== revision || !this.pages.has(page.paneId)) return
      page.currentVisitId = entry.id
      if (page.state.title.trim()) {
        void this.store.updateVisitTitle(entry.id, page.state.title).catch((error: unknown) => {
          console.warn('[agent-work-studio] Could not update browser history title:', error instanceof Error ? error.message : error)
        })
      }
    }).catch((error: unknown) => {
      console.warn('[agent-work-studio] Could not record browser history:', error instanceof Error ? error.message : error)
    })
    void this.refreshNavigation(page)
  }

  private async refreshNavigation(page: PageRecord): Promise<void> {
    const client = this.client
    if (!client) return
    try {
      const history = await client.send('Page.getNavigationHistory', {}, page.sessionId)
      if (!this.pages.has(page.paneId)) return
      const index = typeof history.currentIndex === 'number' ? history.currentIndex : -1
      const entries = Array.isArray(history.entries) ? history.entries : []
      this.patchState(page, {
        canGoBack: index > 0,
        canGoForward: index >= 0 && index < entries.length - 1,
      })
    } catch {
      // A navigation can race target teardown; the next load refreshes it.
    }
  }

  private async refreshPageMeta(page: PageRecord): Promise<void> {
    const raw = await this.evaluate(
      page,
      `JSON.stringify({ title: document.title, url: location.href })`,
    ).catch(() => undefined)
    if (!this.pages.has(page.paneId) || typeof raw !== 'string') return
    let observed: unknown
    try { observed = JSON.parse(raw) } catch { return }
    if (!isRecord(observed)) return
    if (typeof observed.title === 'string' && page.state.title !== observed.title.slice(0, 500)) {
      const title = observed.title.slice(0, 500)
      this.patchState(page, { title })
      if (page.currentVisitId) {
        void this.store.updateVisitTitle(page.currentVisitId, title).catch(() => undefined)
      }
    }
    const url = typeof observed.url === 'string' ? safeBrowserUrl(observed.url) : undefined
    if (url && page.state.url !== url) this.committedNavigation(page, url)
    if (page.state.url && !page.initialHistoryCleared && this.client) {
      page.initialHistoryCleared = true
      // The target begins on about:blank. Drop that bootstrap entry once the
      // first real document exists so Back does not expose an empty page.
      await this.client.send('Page.resetNavigationHistory', {}, page.sessionId).catch(() => undefined)
    }
    await this.refreshNavigation(page)
  }

  async historyList(body: Record<string, unknown>): Promise<BrowserHistoryEntry[]> {
    return this.store.queryHistory(
      typeof body.query === 'string' ? body.query.slice(0, 500) : '',
      typeof body.limit === 'number' ? body.limit : 500,
    )
  }

  async historyDelete(body: Record<string, unknown>): Promise<{ deleted: boolean }> {
    return { deleted: await this.store.deleteHistory(stringField(body.id, '历史记录', 200)) }
  }

  async historyClear(): Promise<{ cleared: true }> {
    await this.store.clearHistory()
    return { cleared: true }
  }

  async credentialsList(): Promise<BrowserCredentialSummary[]> {
    return this.store.listCredentials()
  }

  async credentialsDelete(body: Record<string, unknown>): Promise<{ deleted: boolean }> {
    return { deleted: await this.store.deleteCredential(stringField(body.id, '密码记录', 200)) }
  }

  async credentialsClear(): Promise<{ cleared: true }> {
    await this.store.clearCredentials()
    return { cleared: true }
  }

  async cookiesList(body: Record<string, unknown>): Promise<BrowserCookieRecord[]> {
    const page = this.pageFor(body.paneId)
    const client = this.client
    if (!client) throw new Error('浏览器引擎尚未就绪。')
    const result = await client.send('Storage.getCookies', {}, page.sessionId)
    const cookies = Array.isArray(result.cookies) ? result.cookies.filter(isRecord) : []
    this.cookiesById.clear()
    const records: BrowserCookieRecord[] = []
    for (const cookie of cookies) {
      if (typeof cookie.name !== 'string' || typeof cookie.domain !== 'string') continue
      const id = cookieId(cookie)
      this.cookiesById.set(id, cookie)
      const session = cookie.session === true
      records.push({
        id,
        name: cookie.name,
        value: typeof cookie.value === 'string' ? cookie.value : '',
        domain: cookie.domain,
        path: typeof cookie.path === 'string' ? cookie.path : '/',
        secure: cookie.secure === true,
        httpOnly: cookie.httpOnly === true,
        session,
        ...(session ? {} : { expires: finiteNumber(cookie.expires) }),
        ...(typeof cookie.sameSite === 'string' ? { sameSite: cookie.sameSite } : {}),
        size: typeof cookie.size === 'number' ? cookie.size : 0,
      })
    }
    return records.sort((a, b) => a.domain.localeCompare(b.domain) || a.name.localeCompare(b.name))
  }

  private cookieDeletionParams(cookie: Record<string, unknown>): Record<string, unknown> {
    const params: Record<string, unknown> = {}
    for (const key of ['name', 'domain', 'path', 'secure', 'httpOnly', 'sameSite', 'priority', 'sameParty', 'sourceScheme', 'sourcePort', 'partitionKey']) {
      if (cookie[key] !== undefined) params[key] = cookie[key]
    }
    return params
  }

  async cookiesDelete(body: Record<string, unknown>): Promise<{ deleted: true }> {
    const page = this.pageFor(body.paneId)
    const id = stringField(body.id, 'Cookie', 200)
    const client = this.client
    if (!client) throw new Error('浏览器引擎尚未就绪。')
    let cookie = this.cookiesById.get(id)
    if (!cookie) {
      await this.cookiesList({ paneId: page.paneId })
      cookie = this.cookiesById.get(id)
    }
    if (!cookie) throw new Error('这条 Cookie 已不存在。')
    await client.send('Network.deleteCookies', this.cookieDeletionParams(cookie), page.sessionId)
    this.cookiesById.delete(id)
    return { deleted: true }
  }

  async cookiesClear(body: Record<string, unknown>): Promise<{ cleared: true }> {
    const page = this.pageFor(body.paneId)
    const client = this.client
    if (!client) throw new Error('浏览器引擎尚未就绪。')
    try {
      await client.send('Storage.clearCookies', {}, page.sessionId)
    } catch {
      const result = await client.send('Storage.getCookies', {}, page.sessionId)
      const cookies = Array.isArray(result.cookies) ? result.cookies.filter(isRecord) : []
      for (const cookie of cookies) {
        if (typeof cookie.name === 'string' && typeof cookie.domain === 'string') {
          await client.send('Network.deleteCookies', this.cookieDeletionParams(cookie), page.sessionId)
        }
      }
    }
    this.cookiesById.clear()
    return { cleared: true }
  }

  async clearSiteData(body: Record<string, unknown>): Promise<{ cleared: true }> {
    const page = this.pageFor(body.paneId)
    const client = this.client
    if (!client) throw new Error('浏览器引擎尚未就绪。')
    let origin: string
    if (body.origin !== undefined) {
      try {
        origin = new URL(stringField(body.origin, '网站来源', 1_000)).origin
      } catch {
        throw new Error('网站来源无效。')
      }
    } else {
      origin = browserCredentialOrigin(page.state.url) ?? (page.state.url ? new URL(page.state.url).origin : '')
    }
    if (!origin || !origin.startsWith('http')) throw new Error('没有可清除的 HTTP(S) 网站来源。')
    await client.send('Storage.clearDataForOrigin', {
      origin,
      storageTypes: 'appcache,file_systems,indexdb,local_storage,shader_cache,websql,service_workers,cache_storage,cache',
    }, page.sessionId)
    return { cleared: true }
  }

  async clearCache(body: Record<string, unknown>): Promise<{ cleared: true }> {
    const page = this.pageFor(body.paneId)
    const client = this.client
    if (!client) throw new Error('浏览器引擎尚未就绪。')
    await client.send('Network.clearBrowserCache', {}, page.sessionId)
    return { cleared: true }
  }

  async clearBrowserData(body: Record<string, unknown>): Promise<{ cleared: BrowserClearCategory[] }> {
    if (!Array.isArray(body.categories) || body.categories.length === 0) throw new Error('请选择要清除的数据。')
    const categories = [...new Set(body.categories.filter((value): value is BrowserClearCategory =>
      value === 'history' || value === 'passwords' || value === 'cookies' || value === 'site-data' || value === 'cache'))]
    if (categories.length === 0) throw new Error('没有可清除的数据类别。')
    for (const category of categories) {
      if (category === 'history') await this.store.clearHistory()
      else if (category === 'passwords') await this.store.clearCredentials()
      else if (category === 'cookies') await this.cookiesClear({ paneId: body.paneId })
      else if (category === 'cache') await this.clearCache({ paneId: body.paneId })
      else await this.clearSiteData({ paneId: body.paneId })
    }
    return { cleared: categories }
  }

  /** Stop the independent browser and finish active frame streams. */
  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.closing = true
    for (const subscribers of this.subscribers.values()) {
      for (const subscriber of [...subscribers]) {
        try { subscriber.close() } catch { /* transport already closed */ }
      }
    }
    this.subscribers.clear()
    const client = this.client
    this.client = null
    const child = this.child
    this.child = null
    this.alive = false
    if (client && !client.closed) {
      await Promise.race([client.send('Browser.close').catch(() => undefined), sleep(1_200)])
      client.close()
    }
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM')
      await waitForExit(child, 2_500)
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
    await this.store.flush().catch(() => undefined)
  }
}
