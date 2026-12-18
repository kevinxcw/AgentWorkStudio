import { contextBridge, ipcRenderer } from 'electron'
import type {
  DshCatalog,
  DshProbeResult,
  DshRuntimeStatus,
  FileEntry,
  FileReadResult,
  PersistedWorkbenchState,
  PtyDataEvent,
  PtyExitEvent,
  PtyStartRequest,
  PtyStartResult,
  WorkspaceBootstrap,
  WorkbenchApi,
} from '../shared/types'

const api: WorkbenchApi = {
  workspace: {
    bootstrap: () => ipcRenderer.invoke('workspace:bootstrap') as Promise<WorkspaceBootstrap>,
    setRoot: (root: string) =>
      ipcRenderer.invoke('workspace:set-root', root) as Promise<{ root: string }>,
    choose: () => ipcRenderer.invoke('workspace:choose') as Promise<string | null>,
    listDir: (relativePath: string) =>
      ipcRenderer.invoke('workspace:list-dir', relativePath) as Promise<FileEntry[]>,
    readFile: (relativePath: string) =>
      ipcRenderer.invoke('workspace:read-file', relativePath) as Promise<FileReadResult>,
    writeFile: (relativePath: string, content: string) =>
      ipcRenderer.invoke('workspace:write-file', relativePath, content) as Promise<{ mtimeMs: number }>,
  },
  state: {
    load: () =>
      ipcRenderer.invoke('state:load') as Promise<PersistedWorkbenchState | null>,
    save: (state: PersistedWorkbenchState) =>
      ipcRenderer.invoke('state:save', state) as Promise<void>,
  },
  dsh: {
    getStatus: () => ipcRenderer.invoke('dsh:get-status') as Promise<DshRuntimeStatus>,
    start: () => ipcRenderer.invoke('dsh:start') as Promise<DshRuntimeStatus>,
    stop: () => ipcRenderer.invoke('dsh:stop') as Promise<DshRuntimeStatus>,
    probe: (url: string) => ipcRenderer.invoke('dsh:probe', url) as Promise<DshProbeResult>,
    detect: (savedUrl?: string | null) =>
      ipcRenderer.invoke('dsh:detect', savedUrl ?? null) as Promise<DshProbeResult[]>,
    catalog: (url: string) => ipcRenderer.invoke('dsh:catalog', url) as Promise<DshCatalog>,
    readSkill: (path: string) => ipcRenderer.invoke('dsh:read-skill', path) as Promise<string>,
    setPluginEnabled: (url: string, entryId: string, enabled: boolean) =>
      ipcRenderer.invoke('dsh:set-plugin-enabled', url, entryId, enabled) as Promise<void>,
    setBundleEnabled: (url: string, name: string, enabled: boolean) =>
      ipcRenderer.invoke('dsh:set-bundle-enabled', url, name, enabled) as Promise<void>,
    onStatus: (callback: (status: DshRuntimeStatus) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: DshRuntimeStatus) => callback(payload)
      ipcRenderer.on('dsh:status', listener)
      return () => ipcRenderer.removeListener('dsh:status', listener)
    },
  },
  pty: {
    start: (request: PtyStartRequest) =>
      ipcRenderer.invoke('pty:start', request) as Promise<PtyStartResult>,
    write: (id: string, data: string) => ipcRenderer.send('pty:write', { id, data }),
    resize: (id: string, cols: number, rows: number) =>
      ipcRenderer.send('pty:resize', { id, cols, rows }),
    kill: (id: string) => ipcRenderer.invoke('pty:kill', id) as Promise<void>,
    onData: (callback: (event: PtyDataEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: PtyDataEvent) => callback(payload)
      ipcRenderer.on('pty:data', listener)
      return () => ipcRenderer.removeListener('pty:data', listener)
    },
    onExit: (callback: (event: PtyExitEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: PtyExitEvent) => callback(payload)
      ipcRenderer.on('pty:exit', listener)
      return () => ipcRenderer.removeListener('pty:exit', listener)
    },
  },
}

contextBridge.exposeInMainWorld('workbench', api)
