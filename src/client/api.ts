import type {
  FileEntry,
  FileReadResult,
  DocumentReadResult,
  ImageReadResult,
  PathStatResult,
  PersistedWorkbenchState,
  PtyReadResult,
  PtyStartRequest,
  PtyStartResult,
  WorkbenchBootstrap,
} from '../shared/types'
import type {
  BrowserClearCategory,
  BrowserCookieRecord,
  BrowserCredentialSummary,
  BrowserHistoryEntry,
  BrowserInputEvent,
  BrowserLoginCandidate,
  BrowserStreamEvent,
  BrowserViewState,
} from '../shared/browser'

export class WorkbenchApiError extends Error {}

const API_ROOT = '/agent-work-studio/api'

async function call<T>(route: string, payload: unknown = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_ROOT}/${route}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-agent-work-studio': '1' },
      body: JSON.stringify(payload),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new WorkbenchApiError(`无法联系工作台宿主：${message}`)
  }
  let envelope: { ok?: boolean; value?: unknown; error?: string }
  try {
    envelope = (await response.json()) as typeof envelope
  } catch {
    throw new WorkbenchApiError(`工作台宿主返回了无效响应（${response.status}）。`)
  }
  if (!response.ok || envelope.ok !== true) {
    throw new WorkbenchApiError(envelope.error || `工作台宿主请求失败（${response.status}）。`)
  }
  return envelope.value as T
}

/** Consume the authenticated NDJSON frame stream for one local browser pane. */
export async function streamBrowser(
  paneId: string,
  signal: AbortSignal,
  onEvent: (event: BrowserStreamEvent) => void,
): Promise<void> {
  let response: Response
  try {
    response = await fetch(`${API_ROOT}/browser/stream`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-agent-work-studio': '1' },
      body: JSON.stringify({ paneId }),
      signal,
      cache: 'no-store',
    })
  } catch (error) {
    if (signal.aborted) return
    throw new WorkbenchApiError(`无法连接本地浏览器画面流：${errorMessage(error)}`)
  }
  if (!response.ok || !response.body) {
    let message = `本地浏览器画面流请求失败（${response.status}）。`
    try {
      const data = (await response.json()) as { error?: string }
      if (data.error) message = data.error
    } catch { /* non-JSON network error */ }
    throw new WorkbenchApiError(message)
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        if (line) {
          let event: unknown
          try { event = JSON.parse(line) } catch { event = undefined }
          if (event && typeof event === 'object') onEvent(event as BrowserStreamEvent)
        }
        newline = buffer.indexOf('\n')
      }
    }
  } catch (error) {
    if (signal.aborted) return
    throw new WorkbenchApiError(`本地浏览器画面流中断：${errorMessage(error)}`)
  } finally {
    try { reader.releaseLock() } catch { /* stream already cancelled */ }
  }
  if (!signal.aborted) throw new WorkbenchApiError('本地浏览器的画面流已断开。')
}

export const workbenchApi = {
  bootstrap: (): Promise<WorkbenchBootstrap> => call('bootstrap'),
  saveState: (state: PersistedWorkbenchState): Promise<{ saved: boolean }> => call('state/save', { state }),
  listDir: (path: string): Promise<FileEntry[]> => call('fs/list-dir', { path }),
  statPath: (path: string): Promise<PathStatResult> => call('fs/stat', { path }),
  findWikiFile: (root: string, name: string): Promise<{ path: string | null }> =>
    call('fs/find-wiki-file', { root, name }),
  readFile: (path: string): Promise<FileReadResult> => call('fs/read-file', { path }),
  readImage: (path: string): Promise<ImageReadResult> => call('fs/read-image', { path }),
  readDocument: (path: string): Promise<DocumentReadResult> => call('fs/read-document', { path }),
  openWithDefault: (path: string): Promise<{ opened: boolean }> =>
    call('fs/open-external', { path }),
  openBrowserUrl: (url: string, target: 'default' | 'edge'): Promise<{ opened: boolean }> =>
    call('browser/open-external', { url, target }),
  browserOpen: (input: { paneId: string; url?: string; width: number; height: number }): Promise<BrowserViewState> =>
    call('browser/open', input),
  browserNavigate: (paneId: string, url: string): Promise<BrowserViewState> =>
    call('browser/navigate', { paneId, url }),
  browserReload: (paneId: string): Promise<BrowserViewState> =>
    call('browser/reload', { paneId }),
  browserBack: (paneId: string): Promise<BrowserViewState> =>
    call('browser/back', { paneId }),
  browserForward: (paneId: string): Promise<BrowserViewState> =>
    call('browser/forward', { paneId }),
  browserResize: (paneId: string, width: number, height: number): Promise<{ resized: boolean }> =>
    call('browser/resize', { paneId, width, height }),
  browserInput: (paneId: string, events: BrowserInputEvent[]): Promise<{ sent: boolean }> =>
    call('browser/input', { paneId, events }),
  browserDialog: (paneId: string, accept: boolean, promptText?: string): Promise<{ answered: boolean }> =>
    call('browser/dialog', { paneId, accept, ...(promptText === undefined ? {} : { promptText }) }),
  browserClose: (paneId: string): Promise<{ closed: boolean }> =>
    call('browser/close', { paneId }),
  browserHistory: (query = '', limit = 500): Promise<BrowserHistoryEntry[]> =>
    call('browser/history/list', { query, limit }),
  browserHistoryDelete: (id: string): Promise<{ deleted: boolean }> =>
    call('browser/history/delete', { id }),
  browserHistoryClear: (): Promise<{ cleared: boolean }> => call('browser/history/clear'),
  browserPasswords: (): Promise<BrowserCredentialSummary[]> => call('browser/passwords/list'),
  browserPasswordSave: (input: {
    id?: string
    origin: string
    username: string
    password: string
  }): Promise<BrowserCredentialSummary> => call('browser/passwords/save', input),
  browserPasswordDelete: (id: string): Promise<{ deleted: boolean }> =>
    call('browser/passwords/delete', { id }),
  browserPasswordReveal: (id: string): Promise<{
    id: string
    origin: string
    username: string
    password: string
  } | null> => call('browser/passwords/reveal', { id }),
  browserPasswordCapture: (paneId: string): Promise<BrowserLoginCandidate> =>
    call('browser/passwords/capture', { paneId }),
  browserPasswordConfirmCapture: (token: string, save: boolean): Promise<BrowserCredentialSummary | null> =>
    call('browser/passwords/confirm-capture', { token, save }),
  browserPasswordFill: (paneId: string, credentialId: string): Promise<{ filled: boolean }> =>
    call('browser/passwords/fill', { paneId, credentialId }),
  browserPasswordClear: (): Promise<{ cleared: boolean }> => call('browser/passwords/clear'),
  browserCookies: (paneId: string): Promise<BrowserCookieRecord[]> =>
    call('browser/cookies/list', { paneId }),
  browserCookieDelete: (paneId: string, id: string): Promise<{ deleted: boolean }> =>
    call('browser/cookies/delete', { paneId, id }),
  browserCookiesClear: (paneId: string): Promise<{ cleared: boolean }> =>
    call('browser/cookies/clear', { paneId }),
  browserSiteDataClear: (paneId: string, origin?: string): Promise<{ cleared: boolean }> =>
    call('browser/site-data/clear', { paneId, ...(origin ? { origin } : {}) }),
  browserCacheClear: (paneId: string): Promise<{ cleared: boolean }> =>
    call('browser/cache/clear', { paneId }),
  browserDataClear: (paneId: string, categories: BrowserClearCategory[]): Promise<{ cleared: BrowserClearCategory[] }> =>
    call('browser/data/clear', { paneId, categories }),
  writeFile: (path: string, content: string): Promise<{ mtimeMs: number }> =>
    call('fs/write-file', { path, content }),
  ptyStart: (request: PtyStartRequest): Promise<PtyStartResult> => call('pty/start', request),
  ptyRead: (key: string, after: number): Promise<PtyReadResult> => call('pty/read', { key, after }),
  ptyWrite: (key: string, data: string): Promise<unknown> => call('pty/write', { key, data }),
  ptyResize: (key: string, cols: number, rows: number): Promise<unknown> => call('pty/resize', { key, cols, rows }),
  ptyKill: (key: string): Promise<unknown> => call('pty/kill', { key }),
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
