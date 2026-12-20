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
  findWikiFile: (root: string, name: string): Promise<{ path: string | null }> =>
    call('fs/find-wiki-file', { root, name }),
  readFile: (path: string): Promise<FileReadResult> => call('fs/read-file', { path }),
  readImage: (path: string): Promise<ImageReadResult> => call('fs/read-image', { path }),
  readDocument: (path: string): Promise<DocumentReadResult> => call('fs/read-document', { path }),
  openWithDefault: (path: string): Promise<{ opened: boolean }> =>
    call('fs/open-external', { path }),
  openBrowserUrl: (url: string, target: 'default' | 'edge'): Promise<{ opened: boolean }> =>
    call('browser/open-external', { url, target }),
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
