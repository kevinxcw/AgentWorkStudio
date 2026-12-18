import { promises as fs, mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  net,
  protocol,
  type WebContents,
} from 'electron'
import type { FileEntry, WorkspaceBootstrap } from '../shared/types'
import { attachDshIpc, disposeDshManager } from './dshIpc'
import { attachPtyIpc, disposeAllPtys } from './pty'

app.setName('Agent Work Studio')

const rendererDevUrl = process.env.ELECTRON_RENDERER_URL ?? ''
const envStateDir = process.env.WORKBENCH_STATE_DIR
const stateDir = envStateDir
  ? resolve(envStateDir)
  : app.isPackaged
    ? join(app.getPath('userData'), 'workbench')
    : join(process.cwd(), '.workbench-dev')

// Keep Chromium's Chromium profile, cookies, localStorage and our JSON state
// together. In development this lives inside the repository (gitignored); in a
// packaged app it lives under the normal per-user application data directory.
mkdirSync(stateDir, { recursive: true })
mkdirSync(join(stateDir, 'electron'), { recursive: true })
app.setPath('userData', join(stateDir, 'electron'))

const stateFile = join(stateDir, 'workbench-state.json')
let workspaceRoot: string | null = null
let mainWindow: BrowserWindow | null = null

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'workbench',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
])

function defaultWorkspaceRoot(): string {
  // The app is user-level, not project-level. Explicit overrides remain for
  // isolated development/tests; a normal launch is rooted at the home folder.
  return resolve(process.env.WORKBENCH_WORKSPACE || homedir())
}

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !rel.startsWith(sep))
}

function requireWorkspaceRoot(): string {
  if (!workspaceRoot) throw new Error('尚未选择工作区目录。')
  return workspaceRoot
}

async function currentRealRoot(): Promise<string> {
  return fs.realpath(requireWorkspaceRoot())
}

async function resolveExisting(relativePath: string): Promise<{ root: string; target: string }> {
  if (typeof relativePath !== 'string' || relativePath.includes('\0')) throw new Error('无效的文件路径。')
  const root = await currentRealRoot()
  const requested = resolve(root, relativePath || '.')
  if (!isInside(root, requested)) throw new Error('路径超出了当前工作区。')
  const target = await fs.realpath(requested)
  if (!isInside(root, target)) throw new Error('该路径通过符号链接指向工作区之外。')
  return { root, target }
}

async function resolveWritable(relativePath: string): Promise<{ root: string; target: string }> {
  if (typeof relativePath !== 'string' || relativePath.includes('\0')) throw new Error('无效的文件路径。')
  const root = await currentRealRoot()
  const requested = resolve(root, relativePath)
  if (!isInside(root, requested) || requested === root) throw new Error('路径超出了当前工作区。')
  let target = requested
  try {
    target = await fs.realpath(requested)
    if (!isInside(root, target)) throw new Error('该路径通过符号链接指向工作区之外。')
    const info = await fs.stat(target)
    if (info.isDirectory()) throw new Error('目标是一个目录，不是文件。')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const parent = await fs.realpath(dirname(target))
  if (!isInside(root, parent)) throw new Error('目标目录不在当前工作区内。')
  return { root, target }
}

async function setWorkspaceRoot(root: string): Promise<string> {
  if (typeof root !== 'string' || !root.trim()) throw new Error('工作区路径为空。')
  const resolved = resolve(root.trim())
  const info = await fs.stat(resolved)
  if (!info.isDirectory()) throw new Error('工作区必须是目录。')
  workspaceRoot = resolved
  return resolved
}

function validateState(value: unknown): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('状态必须是一个对象。')
  const state = value as Record<string, unknown>
  if (state.schemaVersion !== 1) throw new Error('不支持的状态版本。')
  if (!Array.isArray(state.pages)) throw new Error('状态缺少 pages。')
  if (!state.panes || !state.apps || !state.documents) throw new Error('状态结构不完整。')
}

function saveStateSync(payload: unknown): void {
  validateState(payload)
  mkdirSync(dirname(stateFile), { recursive: true })
  const temporary = `${stateFile}.${process.pid}.tmp`
  writeFileSync(temporary, JSON.stringify(payload, null, 2), 'utf8')
  renameSync(temporary, stateFile)
}

function isLoopbackDshUrl(candidate: string): boolean {
  try {
    const url = new URL(candidate)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    const host = url.hostname.replace(/^\[|\]$/g, '')
    return host === '127.0.0.1' || host === 'localhost' || host === '::1'
  } catch {
    return false
  }
}

function registerIpc(): void {
  ipcMain.handle('workspace:bootstrap', (): WorkspaceBootstrap => {
    return {
      defaultRoot: defaultWorkspaceRoot(),
      dshUrl: process.env.WORKBENCH_DSH_URL || null,
      appVersion: app.getVersion(),
      platform: process.platform,
    }
  })

  ipcMain.handle('workspace:set-root', async (_event, root: string) => {
    return { root: await setWorkspaceRoot(root) }
  })

  ipcMain.handle('workspace:choose', async () => {
    const window = BrowserWindow.getFocusedWindow() ?? mainWindow
    const options: Electron.OpenDialogOptions = {
      title: '选择工作区目录',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: workspaceRoot ?? defaultWorkspaceRoot(),
    }
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return setWorkspaceRoot(result.filePaths[0])
  })

  ipcMain.handle('workspace:list-dir', async (_event, relativePath: string): Promise<FileEntry[]> => {
    const { root, target } = await resolveExisting(relativePath)
    const info = await fs.stat(target)
    if (!info.isDirectory()) throw new Error('这不是一个目录。')
    const entries = await fs.readdir(target, { withFileTypes: true })
    const mapped: FileEntry[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isFile()) continue
      const absolute = join(target, entry.name)
      mapped.push({
        name: entry.name,
        path: relative(root, absolute).split(sep).join('/'),
        kind: entry.isDirectory() ? 'directory' : 'file',
        hidden: entry.name.startsWith('.'),
      })
    }
    mapped.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1
      return a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' })
    })
    return mapped
  })

  ipcMain.handle('workspace:read-file', async (_event, relativePath: string) => {
    const { target } = await resolveExisting(relativePath)
    const info = await fs.stat(target)
    if (!info.isFile()) throw new Error('这不是一个普通文件。')
    if (info.size > 5 * 1024 * 1024) throw new Error('文件超过 5 MB，初版编辑器暂不打开。')
    const data = await fs.readFile(target)
    if (data.subarray(0, Math.min(data.length, 8192)).includes(0)) {
      throw new Error('文件看起来是二进制文件，不能用文本编辑器打开。')
    }
    return { content: data.toString('utf8'), size: info.size, mtimeMs: info.mtimeMs }
  })

  ipcMain.handle('workspace:write-file', async (_event, relativePath: string, content: string) => {
    if (typeof content !== 'string') throw new Error('文件内容必须是文本。')
    if (Buffer.byteLength(content, 'utf8') > 5 * 1024 * 1024) throw new Error('文件超过 5 MB，初版编辑器暂不保存。')
    const { target } = await resolveWritable(relativePath)
    await fs.writeFile(target, content, 'utf8')
    const info = await fs.stat(target)
    return { mtimeMs: info.mtimeMs }
  })

  ipcMain.handle('state:load', async () => {
    try {
      const text = await fs.readFile(stateFile, 'utf8')
      return JSON.parse(text) as unknown
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      console.warn('[state] Could not read state:', (error as Error).message)
      return null
    }
  })

  ipcMain.handle('state:save', async (_event, payload: unknown) => {
    saveStateSync(payload)
  })
}

function secureWebviewsForWindow(window: BrowserWindow): void {
  window.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    // DSH pages are third-party web content from the workbench's perspective.
    // They must never inherit preload, Node or filesystem capabilities.
    delete webPreferences.preload
    webPreferences.nodeIntegration = false
    webPreferences.nodeIntegrationInSubFrames = false
    webPreferences.contextIsolation = true
    webPreferences.sandbox = true
    webPreferences.webSecurity = true
    webPreferences.allowRunningInsecureContent = false
    webPreferences.plugins = false

    const windowPartition = /^dsh-win-[A-Za-z0-9-]+$/.test(params.partition)
    if (!isLoopbackDshUrl(params.src) || !windowPartition) {
      event.preventDefault()
      console.warn('[security] Blocked an unexpected webview attachment:', params.src, params.partition)
      return
    }
    // Every Workbench-managed DSH window gets its own in-memory partition, so
    // native DSH selection/draft/sidebar state never leaks between windows.
    // The preload writes only the explicitly requested Session target; it
    // exposes no IPC bridge and the DSH page never gains Node access.
    webPreferences.preload = join(__dirname, '../preload/dshWindow.js')
  })

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    const current = window.webContents.getURL()
    try {
      if (new URL(url).origin !== new URL(current).origin) event.preventDefault()
    } catch {
      event.preventDefault()
    }
  })
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1500,
    height: 960,
    minWidth: 1000,
    minHeight: 650,
    show: false,
    backgroundColor: '#0d1015',
    title: 'Agent Work Studio',
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 16 } }
      : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
    },
  })

  secureWebviewsForWindow(mainWindow)
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  if (rendererDevUrl) {
    void mainWindow.loadURL(rendererDevUrl)
  } else {
    void mainWindow.loadURL('workbench://app/index.html')
  }
}

function registerRendererProtocol(): void {
  protocol.handle('workbench', async (request) => {
    try {
      const url = new URL(request.url)
      if (url.hostname !== 'app') return new Response('Not found', { status: 404 })
      const relativePath = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html'
      const rendererDir = resolve(__dirname, '../renderer')
      const filePath = resolve(rendererDir, relativePath)
      if (!isInside(rendererDir, filePath)) return new Response('Forbidden', { status: 403 })
      return await net.fetch(pathToFileURL(filePath).toString())
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() !== 'webview') return
  contents.setWindowOpenHandler(({ url }) => {
    // Workbench-owned popup for plugin/web content (e.g. an in-app
    // authorization or picker page). It remains sandboxed and has no Node
    // access; DSH's in-page dialogs do not use this path at all.
    if (url === 'about:blank' || isLoopbackDshUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 920,
          height: 720,
          parent: mainWindow ?? undefined,
          show: true,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
          },
        },
      }
    }
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    if (!isLoopbackDshUrl(url)) event.preventDefault()
  })
  contents.on('will-redirect', (event, url) => {
    if (!isLoopbackDshUrl(url)) event.preventDefault()
  })
})

app.whenReady().then(() => {
  nativeTheme.themeSource = 'dark'
  if (!rendererDevUrl) registerRendererProtocol()
  registerIpc()
  attachDshIpc()
  attachPtyIpc(() => workspaceRoot)
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
app.on('before-quit', () => {
  disposeDshManager()
  disposeAllPtys()
})
