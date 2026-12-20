import { resolve, join } from 'node:path'
import { homedir } from 'node:os'
import { StateStore } from './stateStore.js'
import { WorkbenchFiles } from './files.js'
import { WorkbenchDocuments, type WorkbenchDocumentsOptions } from './documents.js'
import { TerminalManager, type TerminalManagerOptions } from './terminals.js'
import { openBrowserHandoff, type BrowserHandoffTarget } from './openUrl.js'
import { RemoteBrowserManager, type RemoteBrowserOptions } from './remoteBrowser.js'
import { isSafeBrowserUrl } from '../shared/browserAddress.js'
import type { BrowserStreamEvent } from '../shared/browser.js'
import type { WorkbenchBootstrap } from '../shared/types.js'

export interface WorkbenchHostOptions {
  root: string
  home?: string
  stateDir: string
  terminal?: Omit<TerminalManagerOptions, 'cwd'> & { cwd?: string }
  documents?: WorkbenchDocumentsOptions
  /** Test hook for handing a validated browser URL to the OS or Edge. */
  openUrl?: (url: string, target: BrowserHandoffTarget) => Promise<void>
  /** Independent Edge/Chromium renderer for the local browser window. */
  browser?: Omit<RemoteBrowserOptions, 'stateDir'>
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
  readonly browser: RemoteBrowserManager
  private readonly openUrl: (url: string, target: BrowserHandoffTarget) => Promise<void>

  constructor(options: WorkbenchHostOptions) {
    this.root = resolve(options.root)
    this.home = resolve(options.home ?? process.env.HOME ?? homedir())
    this.stateDir = resolve(options.stateDir)
    this.files = new WorkbenchFiles(this.root, this.home)
    this.documents = new WorkbenchDocuments(this.files, options.documents)
    this.store = new StateStore(this.stateDir)
    this.openUrl = options.openUrl ?? ((url, target) => openBrowserHandoff(url, target))
    this.browser = new RemoteBrowserManager({ ...options.browser, stateDir: this.stateDir })
    this.terminals = new TerminalManager({
      ...options.terminal,
      cwd: options.terminal?.cwd ?? this.root,
      home: options.terminal?.home ?? this.home,
    })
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
      case 'browser/open':
        return this.browser.openBrowser(body)
      case 'browser/navigate':
        return this.browser.navigateBrowser(body)
      case 'browser/reload':
        return this.browser.reloadBrowser(body)
      case 'browser/back':
        return this.browser.historyStep(body.paneId, -1)
      case 'browser/forward':
        return this.browser.historyStep(body.paneId, 1)
      case 'browser/resize':
        return this.browser.resizeBrowser(body)
      case 'browser/input':
        return this.browser.inputBrowser(body)
      case 'browser/dialog':
        return this.browser.answerDialog(body)
      case 'browser/close':
        return this.browser.closeBrowser(body)
      case 'browser/history/list':
        return this.browser.historyList(body)
      case 'browser/history/delete':
        return this.browser.historyDelete(body)
      case 'browser/history/clear':
        return this.browser.historyClear()
      case 'browser/passwords/list':
        return this.browser.credentialsList()
      case 'browser/passwords/save':
        return this.browser.addCredential(body)
      case 'browser/passwords/delete':
        return this.browser.credentialsDelete(body)
      case 'browser/passwords/clear':
        return this.browser.credentialsClear()
      case 'browser/passwords/reveal':
        return this.browser.readCredential(body)
      case 'browser/passwords/capture':
        return this.browser.captureLogin(body)
      case 'browser/passwords/confirm-capture':
        return this.browser.saveCapturedLogin(body)
      case 'browser/passwords/fill':
        return this.browser.fillCredential(body)
      case 'browser/cookies/list':
        return this.browser.cookiesList(body)
      case 'browser/cookies/delete':
        return this.browser.cookiesDelete(body)
      case 'browser/cookies/clear':
        return this.browser.cookiesClear(body)
      case 'browser/site-data/clear':
        return this.browser.clearSiteData(body)
      case 'browser/cache/clear':
        return this.browser.clearCache(body)
      case 'browser/data/clear':
        return this.browser.clearBrowserData(body)
      case 'fs/write-file':
        return this.files.writeFile(body.path, body.content)
      case 'fs/stat':
        return this.files.statPath(body.path)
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
      default:
        throw new Error('未知的工作台接口。')
    }
  }

  subscribeBrowser(
    paneId: unknown,
    send: (event: BrowserStreamEvent) => void,
    close: () => void,
  ): () => void {
    return this.browser.subscribeBrowser(paneId, send, close)
  }

  dispose(): void {
    this.terminals.dispose()
    void this.browser.dispose()
  }
}
