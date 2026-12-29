import type {
  FileEntry,
  FileOperationResult,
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
  BrowserCredentialSecret,
  BrowserCredentialSummary,
  BrowserHistoryEntry,
} from '../shared/browserData'
import type { TerminalThemeResponse } from '../shared/terminalTheme'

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

export const workbenchApi = {
  bootstrap: (): Promise<WorkbenchBootstrap> => call('bootstrap'),
  saveState: (state: PersistedWorkbenchState): Promise<{ saved: boolean }> => call('state/save', { state }),
  listDir: (path: string): Promise<FileEntry[]> => call('fs/list-dir', { path }),
  statPath: (path: string): Promise<PathStatResult> => call('fs/stat', { path }),
  createFileEntry: (
    parent: string,
    name: string,
    kind: FileEntry['kind'],
    resolveConflict = false,
  ): Promise<FileOperationResult> =>
    call('fs/create-entry', { parent, name, kind, resolveConflict }),
  renameFileEntry: (
    path: string,
    name: string,
    resolveConflict = false,
  ): Promise<FileOperationResult> =>
    call('fs/rename-entry', { path, name, resolveConflict }),
  copyFileEntry: (
    path: string,
    targetDirectory: string,
    resolveConflict = false,
  ): Promise<FileOperationResult> =>
    call('fs/copy-entry', { path, targetDirectory, resolveConflict }),
  moveFileEntry: (
    path: string,
    targetDirectory: string,
    resolveConflict = false,
  ): Promise<FileOperationResult> =>
    call('fs/move-entry', { path, targetDirectory, resolveConflict }),
  deleteFileEntry: (path: string): Promise<FileOperationResult> =>
    call('fs/delete-entry', { path }),
  findWikiFile: (root: string, name: string): Promise<{ path: string | null }> =>
    call('fs/find-wiki-file', { root, name }),
  readFile: (path: string): Promise<FileReadResult> => call('fs/read-file', { path }),
  readImage: (path: string): Promise<ImageReadResult> => call('fs/read-image', { path }),
  readDocument: (path: string): Promise<DocumentReadResult> => call('fs/read-document', { path }),
  openWithDefault: (path: string): Promise<{ opened: boolean }> =>
    call('fs/open-external', { path }),
  htmlPreviewUrl: (path: string): Promise<{ url: string }> =>
    call('html-preview/open', { path }),
  openHtmlPreviewExternal: (input: { path: string; url?: string }): Promise<{ opened: boolean }> =>
    call('html-preview/open-external', input),
  resolveHtmlPreviewUrl: (url: string): Promise<{ path: string | null }> =>
    call('html-preview/resolve', { url }),
  openBrowserUrl: (url: string, target: 'default' | 'edge'): Promise<{ opened: boolean }> =>
    call('browser/open-external', { url, target }),
  browserHistory: (query = '', limit = 500): Promise<BrowserHistoryEntry[]> =>
    call('browser/history/list', { query, limit }),
  browserHistoryVisit: (url: string, title = ''): Promise<BrowserHistoryEntry> =>
    call('browser/history/visit', { url, title }),
  browserHistoryTitle: (id: string, title: string): Promise<{ updated: boolean }> =>
    call('browser/history/title', { id, title }),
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
  browserPasswordReveal: (id: string): Promise<BrowserCredentialSecret | null> =>
    call('browser/passwords/reveal', { id }),
  browserPasswordDelete: (id: string): Promise<{ deleted: boolean }> =>
    call('browser/passwords/delete', { id }),
  browserPasswordClear: (): Promise<{ cleared: boolean }> => call('browser/passwords/clear'),
  writeFile: (path: string, content: string): Promise<{ mtimeMs: number }> =>
    call('fs/write-file', { path, content }),
  ptyStart: (request: PtyStartRequest): Promise<PtyStartResult> => call('pty/start', request),
  ptyRead: (key: string, after: number): Promise<PtyReadResult> => call('pty/read', { key, after }),
  ptyWrite: (key: string, data: string): Promise<unknown> => call('pty/write', { key, data }),
  ptyResize: (key: string, cols: number, rows: number): Promise<unknown> => call('pty/resize', { key, cols, rows }),
  ptyKill: (key: string): Promise<unknown> => call('pty/kill', { key }),
  terminalTheme: (dark: boolean): Promise<TerminalThemeResponse | null> =>
    call('terminal/theme', { dark }),
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
