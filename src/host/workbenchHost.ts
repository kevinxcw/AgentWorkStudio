import { resolve, join } from 'node:path'
import { homedir } from 'node:os'
import { StateStore } from './stateStore.js'
import { WorkbenchFiles } from './files.js'
import { WorkbenchDocuments, type WorkbenchDocumentsOptions } from './documents.js'
import { TerminalManager, type TerminalManagerOptions } from './terminals.js'
import { readTerminalThemeFromSystem } from './terminalConfigTheme.js'
import { openBrowserHandoff, type BrowserHandoffTarget } from './openUrl.js'
import { isSafeBrowserUrl, safeBrowserUrl } from '../shared/browserAddress.js'
import { browserCredentialOrigin } from '../shared/browserData.js'
import { BrowserProfileStore } from './browserStore.js'
import { defaultBrowserVaultKeyProvider, type BrowserVaultKeyProvider } from './vaultKey.js'
import { HtmlPreviewServer, MAX_PREVIEW_FILE_BYTES } from './htmlPreview.js'
import { isHtmlPath } from '../shared/fileKinds.js'
import type { WorkbenchBootstrap } from '../shared/types.js'

export interface WorkbenchHostOptions {
  root: string
  home?: string
  stateDir: string
  terminal?: Omit<TerminalManagerOptions, 'cwd'> & { cwd?: string }
  documents?: WorkbenchDocumentsOptions
  /** Test hook for handing a validated browser URL to the OS or Edge. */
  openUrl?: (url: string, target: BrowserHandoffTarget) => Promise<void>
  /** Test hook for the OS-protected key that encrypts workbench-owned logins. */
  browserVaultKeys?: BrowserVaultKeyProvider
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

export function hostDefaultsFromEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): { root: string; stateDir: string } {
  const home = env.HOME || homedir()
  return {
    root: resolve(env.WORKBENCH_PLUGIN_ROOT || home),
    stateDir: resolve(
      env.WORKBENCH_PLUGIN_STATE_DIR ||
        join(env.DSH_HOME || join(home, '.dsh'), 'agent-work-studio'),
    ),
  }
}

/** Transport-neutral operations behind the plugin's same-origin HTTP route. */
export class WorkbenchHost {
  readonly root: string
  readonly home: string
  readonly stateDir: string
  readonly files: WorkbenchFiles
  readonly documents: WorkbenchDocuments
  readonly store: StateStore
  readonly terminals: TerminalManager
  readonly browserData: BrowserProfileStore
  readonly htmlPreview: HtmlPreviewServer
  private readonly openUrl: (url: string, target: BrowserHandoffTarget) => Promise<void>

  constructor(options: WorkbenchHostOptions) {
    this.root = resolve(options.root)
    this.home = resolve(options.home ?? process.env.HOME ?? homedir())
    this.stateDir = resolve(options.stateDir)
    this.files = new WorkbenchFiles(this.root, this.home)
    this.documents = new WorkbenchDocuments(this.files, options.documents)
    this.store = new StateStore(this.stateDir)
    this.openUrl = options.openUrl ?? ((url, target) => openBrowserHandoff(url, target))
    const browserDataDirectory = join(this.stateDir, 'browser')
    this.browserData = new BrowserProfileStore(
      browserDataDirectory,
      options.browserVaultKeys ?? defaultBrowserVaultKeyProvider(browserDataDirectory),
    )
    this.terminals = new TerminalManager({
      ...options.terminal,
      cwd: options.terminal?.cwd ?? this.root,
      home: options.terminal?.home ?? this.home,
    })
    this.htmlPreview = new HtmlPreviewServer()
  }

  async handle(route: string, input: unknown): Promise<unknown> {
    const body = record(input)
    switch (route) {
      case 'bootstrap': {
        const response: WorkbenchBootstrap = {
          root: this.root,
          home: this.home,
          state: await this.store.load(),
        }
        return response
      }
      case 'state/save':
        await this.store.save(body.state)
        return { saved: true }
      case 'fs/list-dir':
        return this.files.listDir(body.path)
      case 'fs/read-file':
        return this.files.readFile(body.path)
      case 'fs/read-image':
        return this.files.readImage(body.path)
      case 'fs/read-document':
        return this.documents.read(body.path)
      case 'fs/open-external':
        await this.documents.openWithDefault(body.path)
        return { opened: true }
      case 'browser/open-external': {
        if (body.target !== 'default' && body.target !== 'edge') {
          throw new Error('浏览器交接目标无效。')
        }
        if (!isSafeBrowserUrl(body.url)) throw new Error('只能把 HTTP(S) 网址交给系统浏览器。')
        await this.openUrl(body.url, body.target)
        return { opened: true }
      }
      case 'html-preview/open': {
        const file = await this.files.resolveExistingFile(body.path)
        if (!isHtmlPath(file.target)) throw new Error('只能预览 .html 或 .htm 文件。')
        if (file.size > MAX_PREVIEW_FILE_BYTES) throw new Error('HTML 文件超过 64 MB，暂不预览。')
        return { url: await this.htmlPreview.register(file.target) }
      }
      case 'html-preview/open-external': {
        const requestedUrl = typeof body.url === 'string' && body.url
          ? safeBrowserUrl(body.url)
          : undefined
        if (requestedUrl) {
          const localFile = await this.htmlPreview.resolveFileUrl(requestedUrl)
          if (localFile) {
            await this.documents.openWithDefault(localFile)
            return { opened: true, local: true }
          }
          if (!this.htmlPreview.ownsUrl(requestedUrl)) {
            await this.openUrl(requestedUrl, 'default')
            return { opened: true, local: false }
          }
        }
        const fallbackPath = typeof body.path === 'string' ? body.path : undefined
        if (fallbackPath) {
          const file = await this.files.resolveExistingFile(fallbackPath)
          if (!isHtmlPath(file.target)) throw new Error('只能把 .html 或 .htm 文件交给默认浏览器。')
          await this.documents.openWithDefault(file.target)
          return { opened: true, local: true }
        }
        if (requestedUrl) {
          await this.openUrl(requestedUrl, 'default')
          return { opened: true, local: false }
        }
        throw new Error('没有可交给默认浏览器的页面。')
      }
      case 'html-preview/resolve': {
        const requestedUrl = typeof body.url === 'string' ? safeBrowserUrl(body.url) : undefined
        return {
          path: requestedUrl ? await this.htmlPreview.resolveFileUrl(requestedUrl) : null,
        }
      }
      case 'browser/history/list': {
        const query = typeof body.query === 'string' ? body.query.slice(0, 500) : ''
        const limit = typeof body.limit === 'number' && Number.isFinite(body.limit) ? body.limit : 500
        return this.browserData.queryHistory(query, limit)
      }
      case 'browser/history/visit': {
        const url = typeof body.url === 'string' ? safeBrowserUrl(body.url) : undefined
        if (!url) throw new Error('浏览历史只接受规范化后的 HTTP(S) 网址。')
        const title = typeof body.title === 'string' ? body.title.slice(0, 500) : ''
        const entry = await this.browserData.recordVisit(url, title)
        if (!entry) throw new Error('无法保存这条浏览历史。')
        return entry
      }
      case 'browser/history/title': {
        const id = stringInput(body.id, '历史记录', 200)
        const title = typeof body.title === 'string' ? body.title.slice(0, 500) : ''
        await this.browserData.updateVisitTitle(id, title)
        return { updated: true }
      }
      case 'browser/history/delete':
        return { deleted: await this.browserData.deleteHistory(stringInput(body.id, '历史记录', 200)) }
      case 'browser/history/clear':
        await this.browserData.clearHistory()
        return { cleared: true }
      case 'browser/passwords/list':
        return this.browserData.listCredentials()
      case 'browser/passwords/save': {
        const rawOrigin = stringInput(body.origin, '网站来源', 1_000)
        const origin = browserCredentialOrigin(rawOrigin)
        if (!origin) throw new Error('密码记录只接受 HTTPS 或本机回环 HTTP 的网站来源。')
        if (body.username !== undefined && typeof body.username !== 'string') throw new Error('用户名无效。')
        const password = stringInput(body.password, '密码', 16_384)
        const id = body.id === undefined ? undefined : stringInput(body.id, '密码记录', 200)
        return this.browserData.saveCredential({
          ...(id ? { id } : {}),
          origin,
          username: typeof body.username === 'string' ? body.username : '',
          password,
        })
      }
      case 'browser/passwords/reveal':
        return this.browserData.revealCredential(stringInput(body.id, '密码记录', 200))
      case 'browser/passwords/delete':
        return { deleted: await this.browserData.deleteCredential(stringInput(body.id, '密码记录', 200)) }
      case 'browser/passwords/clear':
        await this.browserData.clearCredentials()
        return { cleared: true }
      case 'fs/write-file':
        return this.files.writeFile(body.path, body.content)
      case 'fs/stat':
        return this.files.statPath(body.path)
      case 'fs/create-entry':
        return this.files.createEntry(
          body.parent,
          body.name,
          body.kind === 'directory' ? 'directory' : 'file',
          body.resolveConflict === true,
        )
      case 'fs/rename-entry':
        return this.files.renameEntry(body.path, body.name, body.resolveConflict === true)
      case 'fs/copy-entry':
        return this.files.copyEntry(body.path, body.targetDirectory, body.resolveConflict === true)
      case 'fs/move-entry':
        return this.files.moveEntry(body.path, body.targetDirectory, body.resolveConflict === true)
      case 'fs/delete-entry':
        return this.files.deleteEntry(body.path)
      case 'fs/find-wiki-file':
        return { path: await this.files.findWikiFile(body.root, body.name) }
      case 'pty/start':
        return this.terminals.start(body)
      case 'pty/read':
        return this.terminals.read(body.key, body.after)
      case 'pty/write':
        this.terminals.write(body.key, body.data)
        return { written: true }
      case 'pty/resize':
        this.terminals.resize(body.key, body.cols, body.rows)
        return { resized: true }
      case 'pty/kill':
        this.terminals.kill(body.key)
        return { killed: true }
      case 'terminal/theme':
        return readTerminalThemeFromSystem({
          home: this.home,
          env: process.env,
          platform: process.platform,
          dark: body.dark === true,
        })
      default:
        throw new Error('未知的工作台接口。')
    }
  }

  dispose(): void {
    this.terminals.dispose()
    this.htmlPreview.dispose()
    void this.browserData.flush().catch(() => undefined)
  }
}

function stringInput(value: unknown, name: string, max: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    throw new Error(`${name}无效。`)
  }
  return value
}
