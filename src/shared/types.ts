export const SCHEMA_VERSION = 1

export type AppKind = 'files' | 'editor' | 'terminal'
export type SplitDirection = 'row' | 'column'

export interface Pane {
  id: string
  appId: string
}

export interface PaneLeaf {
  type: 'pane'
  paneId: string
}

export interface SplitNode {
  type: 'split'
  id: string
  direction: SplitDirection
  /** Share of the available space given to `first`, between 0.08 and 0.92. */
  ratio: number
  first: LayoutNode
  second: LayoutNode
}

export type LayoutNode = PaneLeaf | SplitNode

export interface WorkPage {
  id: string
  name: string
  layout: LayoutNode
}

export interface AppInstance {
  id: string
  kind: AppKind
  /** Editor windows point at one shared document buffer keyed by workspace-relative path. */
  filePath?: string
}

export type DocumentStatus = 'loading' | 'ready' | 'error'

export interface DocumentState {
  path: string
  name: string
  content: string
  savedContent: string
  status: DocumentStatus
  error?: string
  lastSavedAt?: number
}

export interface DshState {
  /** A loopback DSH Web URL. May carry a one-time login token, so it is never put in docs. */
  url: string | null
  sessionId: string | null
  /**
   * Where `url` came from. Older saved state has no source and is treated as
   * a manually supplied URL. A managed URL belongs to a DSH Web process
   * launched by the workbench and is replaced when that process goes away.
   */
  source?: 'manual' | 'managed' | null
  /** When true (the default), auto-start a local DSH Web if no connection is available. */
  autoStart?: boolean
}

export type DshRuntimeState = 'stopped' | 'starting' | 'running' | 'error'

export interface DshRuntimeStatus {
  state: DshRuntimeState
  /** Loopback URL printed by a managed DSH process. May contain a login token. */
  url: string | null
  message: string | null
  pid: number | null
}

export type DshProbeKind = 'ready' | 'needs-auth' | 'unavailable' | 'not-dsh'

export interface DshProbeResult {
  /** The probed candidate; may contain a token if one was supplied in the candidate. */
  url: string
  kind: DshProbeKind
  message?: string
}

export interface WorkbenchState {
  schemaVersion: typeof SCHEMA_VERSION
  workspaceRoot: string | null
  pages: WorkPage[]
  activePageId: string
  panes: Record<string, Pane>
  apps: Record<string, AppInstance>
  documents: Record<string, DocumentState>
  dsh: DshState
  /** Workbench-owned application windows. DSH session/plugin/skill views open here as independent instances. */
  windows: WorkWindow[]
  activeWindowId: string
  /** Temporary presentation state. Deliberately excluded from persistence. */
  expandedPaneId: string | null
}

export interface PersistedWorkbenchState {
  schemaVersion: typeof SCHEMA_VERSION
  workspaceRoot: string | null
  pages: WorkPage[]
  activePageId: string
  panes: Record<string, Pane>
  apps: Record<string, AppInstance>
  documents: Record<string, DocumentState>
  dsh: DshState
  windows: WorkWindow[]
  activeWindowId: string
}

export type WorkWindowKind = 'home' | 'session' | 'plugin' | 'skill'

export interface WorkWindow {
  id: string
  kind: WorkWindowKind
  title: string
  /** Session id, plugin bundle name, or skill name. Home uses `home`. */
  targetId: string
}

export interface DshSessionInfo {
  sessionId: string
  title: string
  updatedAt: number
  running: boolean
  blank: boolean
  cwd?: string
  agentPreset?: string
}

export interface DshSkillInfo {
  name: string
  description: string
  path?: string
  whenToUse?: string
  modelInvocable: boolean
}

export interface DshPluginInfo {
  entryId: string
  moduleName: string
  title: string
  description: string
  enabled: boolean
  active: boolean
  readOnlyReason?: string
}

export interface DshBundleInfo {
  name: string
  title: string
  description: string
  enabled: boolean
  installed: boolean
  official: boolean
  optional: boolean
  availability: string
  readOnlyReason?: string
  pluginIds: string[]
}

export interface DshCatalog {
  sessions: DshSessionInfo[]
  skills: DshSkillInfo[]
  bundles: DshBundleInfo[]
  plugins: DshPluginInfo[]
  fetchedAt: number
}

export interface FileEntry {
  name: string
  /** Path relative to the current workspace root, always using `/`. */
  path: string
  kind: 'file' | 'directory'
  hidden: boolean
}

export interface FileReadResult {
  content: string
  size: number
  mtimeMs: number
}

export interface WorkspaceBootstrap {
  defaultRoot: string
  /** Provided by WORKBENCH_DSH_URL for development and automated checks. */
  dshUrl: string | null
  appVersion: string
  platform: string
}

export interface PtyStartRequest {
  cols: number
  rows: number
}

export interface PtyStartResult {
  id: string
  shell: string
  cwd: string
}

export interface PtyDataEvent {
  id: string
  /** Base64-encoded raw terminal output. */
  data: string
}

export interface PtyExitEvent {
  id: string
  code: number | null
  signal: number | null
}

/**
 * The whole renderer -> main capability surface. The renderer has no direct
 * access to Node, `fs` or child_process.
 */
export interface WorkbenchApi {
  workspace: {
    bootstrap(): Promise<WorkspaceBootstrap>
    setRoot(root: string): Promise<{ root: string }>
    choose(): Promise<string | null>
    listDir(relativePath: string): Promise<FileEntry[]>
    readFile(relativePath: string): Promise<FileReadResult>
    writeFile(relativePath: string, content: string): Promise<{ mtimeMs: number }>
  }
  state: {
    load(): Promise<PersistedWorkbenchState | null>
    save(state: PersistedWorkbenchState): Promise<void>
  }
  dsh: {
    getStatus(): Promise<DshRuntimeStatus>
    start(): Promise<DshRuntimeStatus>
    stop(): Promise<DshRuntimeStatus>
    probe(url: string): Promise<DshProbeResult>
    detect(savedUrl?: string | null): Promise<DshProbeResult[]>
    catalog(url: string): Promise<DshCatalog>
    readSkill(path: string): Promise<string>
    setPluginEnabled(url: string, entryId: string, enabled: boolean): Promise<void>
    setBundleEnabled(url: string, name: string, enabled: boolean): Promise<void>
    onStatus(callback: (status: DshRuntimeStatus) => void): () => void
  }
  pty: {
    start(request: PtyStartRequest): Promise<PtyStartResult>
    write(id: string, data: string): void
    resize(id: string, cols: number, rows: number): void
    kill(id: string): Promise<void>
    onData(callback: (event: PtyDataEvent) => void): () => void
    onExit(callback: (event: PtyExitEvent) => void): () => void
  }
}
