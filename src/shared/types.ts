import type { EditorSettings } from './editorSettings.js'
import type { ImageMime, ReadonlyDocumentKind } from './fileKinds.js'
import type { WorkbenchSettings } from './workbenchSettings.js'

export const SCHEMA_VERSION = 13
export const LEGACY_SCHEMA_VERSIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const

export type LocalAppKind = 'files' | 'editor' | 'terminal'
/** Session and native DSH-page windows are composed by the Client half. */
export type AppKind =
  | LocalAppKind
  | 'image'
  | 'document'
  | 'session'
  | 'dsh-page'
  | 'dsh-terminal'
  | 'browser'
/** DSH's subagent route identity used when retaining a child conversation. */
export type SubagentWindowMode = 'one-shot' | 'continuable' | 'unknown'
export type MarkdownViewMode = 'edit' | 'source' | 'read'
export type SplitDirection = 'row' | 'column'
/** Four edge snap zones supported by window dragging, plus a whole-workspace drop. */
export type SnapZone = 'left' | 'right' | 'top' | 'bottom' | 'fill'
/** Direction used by the new-window dialog for an explicit split. */
export type InsertionZone = Exclude<SnapZone, 'fill'>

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
  /**
   * Durable, monotonic workspace number. It is the window-ownership coordinate
   * shown in the UI and preserved across restarts; deleting a workspace never
   * reuses or renumbers it. Window placement remains determined by `layout`.
   */
  workspaceNo: number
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
  /** User-defined window title. Empty/absent means the automatic/dynamic title. */
  customTitle?: string
  /** Files window: the absolute directory currently used as its tree root. */
  fileRoot?: string
  /** Files window: whether dotfiles are shown in its tree. */
  showHidden?: boolean
  /** Markdown editor windows: persisted per-window view. Absent means `edit`. */
  markdownViewMode?: MarkdownViewMode
  /**
   * Editor windows point at one shared document buffer keyed by absolute path.
   * `directory` is the initial/blank-document directory context.
   */
  filePath?: string
  /** Directory context for editor and terminal windows (and a new Session's cwd). */
  directory?: string
  /** Session windows are bound to one durable DSH Session identity. */
  sessionId?: string
  /** Subagent child chats need their exact parent/mode route to retain and render. */
  sessionParentId?: string
  sessionMode?: SubagentWindowMode
  /** Non-conversation windows mirror one registered main-slot page. */
  panelId?: string
  /** Workbench window bridged from DSH's right-sidebar terminal tab type. */
  dshTerminalId?: string
  /** New persistent terminals chosen from a shell path instead of an existing id. */
  dshShellPath?: string
  /** Embedded browser window: last committed HTTP(S) address (canonical URL). */
  browserUrl?: string
  /**
   * Embedded browser in local HTML preview mode. Mutually exclusive with
   * browserUrl; the Host issues a fresh loopback URL for this path on mount.
   */
  htmlPath?: string
  /** Title captured when a native DSH page was opened as a window. */
  title?: string
  /**
   * Terminal windows: ordered front-end pages (tabs). Each page owns a stable
   * identity independent from the workbench pane, so splitting/merging windows
   * never restarts the underlying terminal process.
   */
  terminalTabs?: TerminalTab[]
  /** Terminal windows: id of the visible page from `terminalTabs`. */
  activeTerminalTabId?: string
}

/** One front-end terminal page hosted inside a terminal window. */
export interface TerminalTab {
  /** Stable page identity used as the PTY / DSH terminal runtime key. */
  id: string
  kind: 'terminal' | 'dsh-terminal'
  /** Optional title supplied by the backend (DSH persistent terminals). */
  title?: string
  /** Initial directory for local terminals or Session directory context. */
  directory?: string
  /** DSH persistent terminal Session ownership. */
  sessionId?: string
  /** Existing DSH persistent terminal id when this page adopts one. */
  dshTerminalId?: string
  /** Explicit shell path for a new DSH persistent terminal page. */
  dshShellPath?: string
}

/** Complete description of a window built by the unified New Window dialog. */
export type NewWindowSpec =
  | { kind: 'files'; fileRoot: string; showHidden?: boolean }
  | { kind: 'editor'; directory: string; filePath?: string }
  | { kind: 'image'; directory: string; filePath: string }
  | { kind: 'document'; directory: string; filePath: string }
  | { kind: 'terminal'; directory: string }
  | { kind: 'session'; sessionId: string; title?: string; directory?: string }
  | { kind: 'browser'; url?: string; htmlPath?: string; directory?: string }
  | { kind: 'dsh-page'; panelId: string; title: string }

/** Explicit placement relative to a target window, or filling an empty workspace. */
export interface WindowPlacement {
  targetPaneId: string | null
  zone: SnapZone
  /** Fill the visible unused height below a stack of collapsed title bars. */
  blankTail?: BlankTailTarget
}

/** A visible blank column below collapsed title bars that accepts a window. */
export interface BlankTailTarget {
  kind: 'pane' | 'split'
  id: string
}

export type DocumentStatus = 'loading' | 'ready' | 'error'

export type DocumentZoomMode = 'width' | 'page' | 'custom'

/**
 * Per-window view state. Keyed by the stable pane id and persisted with the
 * layout, so remounting a window or restarting DSH restores what the user was
 * looking at without storing derived/regenerable content (directory listings,
 * PDF bytes, terminal output).
 */
export interface PaneUiState {
  /** Files window: expansion intent and scroll position. */
  filesExpandedPaths?: string[]
  filesScrollTop?: number
  /** Code/text editor: current document and CodeMirror selection/scroll. */
  editorPath?: string
  editorAnchor?: number
  editorHead?: number
  editorScrollTop?: number
  /** Read-mode Markdown scroll (separate from the source/editor scroll). */
  editorReadScrollTop?: number
  /** PDF / Office document viewer: zoom and scroll state. */
  documentZoomMode?: DocumentZoomMode
  documentScale?: number
  documentScrollTop?: number
  documentScrollLeft?: number
  documentSheetIndex?: number
  /** Image viewer: zoom (fit or a numeric scale) and scroll. */
  imageZoom?: number | 'fit'
  imageScrollTop?: number
  imageScrollLeft?: number
}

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
  /** Next never-reused workspace number; persisted with the workspace list. */
  nextWorkspaceNo: number
  activePageId: string
  panes: Record<string, Pane>
  apps: Record<string, AppInstance>
  documents: Record<string, DocumentState>
  /** Global, non-document presentation settings for every editor window. */
  editorSettings: EditorSettings
  /** Workbench-wide preferences, terminal settings, window defaults and keymap. */
  settings: WorkbenchSettings
  /** Durable per-window view state keyed by pane id. */
  paneUi: Record<string, PaneUiState>
  /** Temporary presentation state. Deliberately excluded from persistence. */
  expandedPaneId: string | null
  /**
   * Windows rolled up in place to their title bar. Runtime-only like
   * expandedPaneId; a reload restores every window from the saved layout.
   */
  collapsedPaneIds: string[]
  /** Last window the user interacted with on the visible workspace. */
  focusedPaneId: string | null
  /** Runtime-only last focused window per workspace, restored on tab switches. */
  pageFocusMemory: Record<string, string>
  /** Runtime directory reported by live local shells, keyed by pane id. */
  terminalCwds: Record<string, string>
}

export type PersistedWorkbenchState = Omit<
  WorkbenchState,
  'expandedPaneId' | 'collapsedPaneIds' | 'focusedPaneId' | 'pageFocusMemory' | 'terminalCwds'
>

export interface FileEntry {
  name: string
  /** Absolute path using `/`; the files window owns its current root. */
  path: string
  kind: 'file' | 'directory'
  hidden: boolean
}

export type FileEntryKind = FileEntry['kind']

/**
 * Result of a namespaced file-tree mutation. A conflict is a normal response,
 * not a transport error: the UI asks the user before retrying with
 * `resolveConflict: true`, which lets the Host choose a non-clobbering name
 * following the current platform's file-manager convention.
 */
export type FileOperationResult =
  | {
      status: 'done'
      path: string
      kind: FileEntryKind | 'removed'
      /** Original absolute path for rename/move. */
      previousPath?: string
    }
  | {
      status: 'conflict'
      path: string
      kind: FileEntryKind
      name: string
    }

export interface PathStatResult {
  path: string
  kind: 'file' | 'directory'
  size: number
  mtimeMs: number
}

export interface FileReadResult {
  content: string
  size: number
  mtimeMs: number
}

export interface ImageReadResult {
  /** Raw image bytes encoded as base64; never persisted in workbench state. */
  base64: string
  mime: ImageMime
  size: number
  mtimeMs: number
}

export interface SpreadsheetSheet {
  name: string
  /** Stringified cell display values, padded to `columnCount`. Host produces no formulas. */
  rows: string[][]
  rowCount: number
  columnCount: number
  /** True when the source sheet had more rows or columns than the preview limit. */
  truncated: boolean
}

export interface SpreadsheetWorkbook {
  sheets: SpreadsheetSheet[]
  totalSheets: number
  truncated: boolean
}

/**
 * Read-only PDF-family bytes (`pdf/pdfBase64`) or a parsed spreadsheet. Office
 * formats are converted to PDF on the Host, so the renderer never receives
 * untrusted Office HTML or executes document macros.
 */
export type DocumentReadResult =
  | {
      kind: Exclude<ReadonlyDocumentKind, 'xlsx'>
      base64: string
      mime: 'application/pdf'
      size: number
      mtimeMs: number
      converted: boolean
    }
  | {
      kind: 'xlsx'
      workbook: SpreadsheetWorkbook
      size: number
      mtimeMs: number
    }

export interface WorkbenchBootstrap {
  root: string
  home: string
  state: PersistedWorkbenchState | null
}

export interface PtyStartRequest {
  /** The pane id is the terminal's stable identity across a panel remount. */
  key: string
  cols: number
  rows: number
  /** Per-terminal starting directory. An existing shell keeps its live cwd. */
  cwd?: string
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
  /** Local shell's current working directory when the bridge knows it. */
  cwd?: string
  error?: string
}
