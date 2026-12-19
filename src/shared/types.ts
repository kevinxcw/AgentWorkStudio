export const SCHEMA_VERSION = 3
export const LEGACY_SCHEMA_VERSIONS = [1, 2] as const

export type LocalAppKind = 'files' | 'editor' | 'terminal'
/** Session and native DSH-page windows are composed by the Client half. */
export type AppKind = LocalAppKind | 'session' | 'dsh-page'
export type SplitDirection = 'row' | 'column'
/** Four edge snap zones supported by window dragging, plus a whole-workspace drop. */
export type SnapZone = 'left' | 'right' | 'top' | 'bottom' | 'fill'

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
  /**
   * A workspace can be an empty canvas: windows are inserted by clicking a
   * Session/plugin or by dragging an existing window here.
   */
  layout: LayoutNode | null
}

export interface AppInstance {
  id: string
  kind: AppKind
  /** Editor windows point at one shared document buffer keyed by home-relative path. */
  filePath?: string
  /** Session windows are bound to one durable DSH Session identity. */
  sessionId?: string
  /** Non-conversation windows mirror one registered main-slot page. */
  panelId?: string
  /** Title captured when a native DSH page was opened as a window. */
  title?: string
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

/** Workbench-owned canvas state. DSH owns sessions, plugins, skills, and navigation. */
export interface WorkbenchState {
  schemaVersion: typeof SCHEMA_VERSION
  workspaceRoot: string
  /** Global display mode. Off keeps the native DSH main column in place. */
  modeEnabled: boolean
  pages: WorkPage[]
  activePageId: string
  panes: Record<string, Pane>
  apps: Record<string, AppInstance>
  documents: Record<string, DocumentState>
  /** Temporary presentation state. Deliberately excluded from persistence. */
  expandedPaneId: string | null
}

export type PersistedWorkbenchState = Omit<WorkbenchState, 'expandedPaneId'>

export interface FileEntry {
  name: string
  /** Path relative to the user-level root, always using `/`. */
  path: string
  kind: 'file' | 'directory'
  hidden: boolean
}

export interface FileReadResult {
  content: string
  size: number
  mtimeMs: number
}

export interface WorkbenchBootstrap {
  root: string
  state: PersistedWorkbenchState | null
}

export interface PtyStartRequest {
  /** The pane id is the terminal's stable identity across a panel remount. */
  key: string
  cols: number
  rows: number
}

export interface PtyStartResult {
  id: string
  shell: string
  cwd: string
}

export interface PtyOutputChunk {
  seq: number
  /** Base64-encoded raw terminal output. */
  data: string
}

export interface PtyReadResult {
  chunks: PtyOutputChunk[]
  next: number
  exited: boolean
  code: number | null
  error?: string
}
