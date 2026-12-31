import {
  SCHEMA_VERSION,
  type AppKind,
  type MarkdownViewMode,
  type PaneUiState,
  type PersistedWorkbenchState,
  type TerminalTab,
} from './types.js'
import { DEFAULT_EDITOR_SETTINGS, isValidEditorSettings } from './editorSettings.js'
import {
  createDefaultWorkbenchSettings,
  isValidWorkbenchSettings,
} from './workbenchSettings.js'
import { normalizeAbsolutePath, parentDirectory, resolveLegacyWorkbenchPath } from './paths.js'
import { isSafeBrowserUrl } from './browserAddress.js'
import { isHtmlPath } from './fileKinds.js'

const APP_KINDS = new Set<AppKind>([
  'files',
  'editor',
  'terminal',
  'image',
  'document',
  'session',
  'dsh-page',
  'dsh-terminal',
  'browser',
])
const MARKDOWN_VIEW_MODES = new Set<MarkdownViewMode>(['edit', 'source', 'read'])
const SUBAGENT_WINDOW_MODES = new Set(['one-shot', 'continuable', 'unknown'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isAbsolutePath(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('/') && !value.includes('\0')
}

function isLayoutNode(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (value.type === 'pane') return typeof value.paneId === 'string'
  if (value.type !== 'split') return false
  return (
    typeof value.id === 'string' &&
    (value.direction === 'row' || value.direction === 'column') &&
    typeof value.ratio === 'number' &&
    Number.isFinite(value.ratio) &&
    value.ratio >= 0.08 &&
    value.ratio <= 0.92 &&
    isLayoutNode(value.first) &&
    isLayoutNode(value.second)
  )
}

/** Shape shared by the current and every legacy workbench state. */
function hasCanvasShape(value: Record<string, unknown>, allowEmptyLayouts: boolean): boolean {
  if (typeof value.workspaceRoot !== 'string' || !Array.isArray(value.pages) || value.pages.length === 0) {
    return false
  }
  if (typeof value.activePageId !== 'string' || !isRecord(value.panes) || !isRecord(value.apps)) return false
  if (!isRecord(value.documents)) return false
  if (
    !value.pages.every(
      (page) =>
        isRecord(page) &&
        typeof page.id === 'string' &&
        typeof page.name === 'string' &&
        (page.layout === null ? allowEmptyLayouts : isLayoutNode(page.layout)),
    )
  ) {
    return false
  }
  if (!value.pages.some((page) => isRecord(page) && page.id === value.activePageId)) return false
  if (!Object.values(value.panes).every((pane) => isRecord(pane) && typeof pane.appId === 'string')) return false
  return true
}

function isCommonApp(value: Record<string, unknown>): boolean {
  if (typeof value.id !== 'string' || !APP_KINDS.has(value.kind as AppKind)) return false
  if (value.customTitle !== undefined && typeof value.customTitle !== 'string') return false
  if (value.title !== undefined && typeof value.title !== 'string') return false
  return true
}

function isLegacyApp(value: unknown): boolean {
  if (!isRecord(value) || !isCommonApp(value)) return false
  if (value.kind === 'image') return false
  if (value.kind === 'session') return typeof value.sessionId === 'string' && value.sessionId.length > 0
  if (value.kind === 'dsh-page') return typeof value.panelId === 'string' && value.panelId.length > 0
  return value.filePath === undefined || typeof value.filePath === 'string'
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isTerminalTab(value: unknown): value is TerminalTab {
  if (!isRecord(value) || !isNonEmptyString(value.id)) return false
  if (value.title !== undefined && typeof value.title !== 'string') return false
  if (value.kind === 'terminal') {
    return (
      isAbsolutePath(value.directory)
      && value.sessionId === undefined
      && value.dshTerminalId === undefined
      && value.dshShellPath === undefined
    )
  }
  if (value.kind === 'dsh-terminal') {
    return (
      isNonEmptyString(value.sessionId)
      && (value.directory === undefined || isAbsolutePath(value.directory))
      && (value.dshTerminalId === undefined || isNonEmptyString(value.dshTerminalId))
      && (value.dshShellPath === undefined || isNonEmptyString(value.dshShellPath))
    )
  }
  return false
}

/**
 * A terminal window owns an ordered, duplicate-free set of pages and mirrors
 * its active page into the legacy app fields used by titles and navigation.
 */
function hasValidTerminalPages(value: Record<string, unknown>): boolean {
  const tabs = value.terminalTabs
  if (!Array.isArray(tabs) || tabs.length === 0 || tabs.length > 256) return false
  if (!tabs.every(isTerminalTab)) return false
  const ids = new Set<string>()
  for (const tab of tabs as TerminalTab[]) {
    if (ids.has(tab.id)) return false
    ids.add(tab.id)
  }
  const active = (tabs as TerminalTab[]).find((tab) => tab.id === value.activeTerminalTabId)
  if (!active) return false
  return (
    active.kind === value.kind
    && active.title === value.title
    && active.directory === value.directory
    && active.sessionId === value.sessionId
    && active.dshTerminalId === value.dshTerminalId
    && active.dshShellPath === value.dshShellPath
  )
}

/**
 * Schema 6 adds a read-only document window and global editor settings.
 * A files window must own a root and hidden-file preference; editors and
 * terminals must own a directory. Image/document windows own both their
 * directory context and an absolute file path, but never a text document.
 */
function isCurrentApp(value: unknown, requireTerminalTabs = true): boolean {
  if (!isRecord(value) || !isCommonApp(value)) return false
  if (value.kind === 'session') {
    const parent = value.sessionParentId
    const mode = value.sessionMode
    if (
      (parent !== undefined || mode !== undefined)
      && (typeof parent !== 'string' || parent.length === 0
        || typeof mode !== 'string' || !SUBAGENT_WINDOW_MODES.has(mode))
    ) {
      return false
    }
    return (
      typeof value.sessionId === 'string' &&
      value.sessionId.length > 0 &&
      (value.directory === undefined || isAbsolutePath(value.directory))
    )
  }
  if (value.kind === 'dsh-page') return typeof value.panelId === 'string' && value.panelId.length > 0
  if (value.kind === 'dsh-terminal') {
    const valid = (
      typeof value.sessionId === 'string' &&
      value.sessionId.length > 0 &&
      (value.directory === undefined || isAbsolutePath(value.directory)) &&
      (value.dshTerminalId === undefined
        || (typeof value.dshTerminalId === 'string' && value.dshTerminalId.length > 0)) &&
      (value.dshShellPath === undefined
        || (typeof value.dshShellPath === 'string' && value.dshShellPath.length > 0))
    )
    return valid && (!requireTerminalTabs || hasValidTerminalPages(value))
  }
  if (value.kind === 'browser') {
    if (value.htmlPath !== undefined) {
      return (
        isAbsolutePath(value.htmlPath)
        && isHtmlPath(value.htmlPath)
        && isAbsolutePath(value.directory)
        && value.browserUrl === undefined
      )
    }
    return value.browserUrl === undefined || isSafeBrowserUrl(value.browserUrl)
  }
  if (value.kind === 'image') {
    return isAbsolutePath(value.filePath) && isAbsolutePath(value.directory)
  }
  if (value.kind === 'document') {
    return isAbsolutePath(value.filePath) && isAbsolutePath(value.directory)
  }
  if (value.kind === 'files') {
    return isAbsolutePath(value.fileRoot) && typeof value.showHidden === 'boolean'
  }
  if (value.kind === 'terminal') {
    return isAbsolutePath(value.directory)
      && (!requireTerminalTabs || hasValidTerminalPages(value))
  }
  if (value.filePath !== undefined && !isAbsolutePath(value.filePath)) return false
  if (
    value.markdownViewMode !== undefined
    && !MARKDOWN_VIEW_MODES.has(value.markdownViewMode as MarkdownViewMode)
  ) {
    return false
  }
  return isAbsolutePath(value.directory)
}

function hasValidStateBody(
  value: Record<string, unknown>,
  requireEditorSettings = true,
  requireTerminalTabs = true,
): boolean {
  return (
    typeof value.modeEnabled === 'boolean' &&
    hasCanvasShape(value, true) &&
    (!requireEditorSettings || isValidEditorSettings(value.editorSettings)) &&
    Object.values(value.apps as Record<string, unknown>).every((app) =>
      isCurrentApp(app, requireTerminalTabs),
    )
  )
}

function optionalNumberInRange(value: unknown, min: number, max?: number): boolean {
  if (value === undefined) return true
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) return false
  return max === undefined || value <= max
}

function isWorkspaceNo(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

function hasValidWorkspaceNumbering(value: Record<string, unknown>): boolean {
  if (!Array.isArray(value.pages) || !isWorkspaceNo(value.nextWorkspaceNo)) return false
  const seen = new Set<number>()
  let maximum = 0
  for (const page of value.pages) {
    if (!isRecord(page) || !isWorkspaceNo(page.workspaceNo) || seen.has(page.workspaceNo)) return false
    seen.add(page.workspaceNo)
    maximum = Math.max(maximum, page.workspaceNo)
  }
  return value.nextWorkspaceNo > maximum
}

export function isValidPaneUiState(value: unknown): value is PaneUiState {
  if (!isRecord(value)) return false
  if (
    value.filesExpandedPaths !== undefined
    && (!Array.isArray(value.filesExpandedPaths)
      || !value.filesExpandedPaths.every(isAbsolutePath)
      || value.filesExpandedPaths.length > 5000)
  ) {
    return false
  }
  if (value.editorPath !== undefined && !isAbsolutePath(value.editorPath)) return false
  if (value.editorAnchor !== undefined || value.editorHead !== undefined) {
    if (!optionalNumberInRange(value.editorAnchor, 0) || !optionalNumberInRange(value.editorHead, 0)) {
      return false
    }
  }
  if (
    value.documentZoomMode !== undefined
    && value.documentZoomMode !== 'width'
    && value.documentZoomMode !== 'page'
    && value.documentZoomMode !== 'custom'
  ) {
    return false
  }
  if (value.documentScale !== undefined && !optionalNumberInRange(value.documentScale, 0.1, 12)) {
    return false
  }
  if (value.documentSheetIndex !== undefined) {
    if (!Number.isInteger(value.documentSheetIndex) || (value.documentSheetIndex as number) < 0) {
      return false
    }
  }
  if (
    value.imageZoom !== undefined
    && value.imageZoom !== 'fit'
    && !optionalNumberInRange(value.imageZoom, 0.05, 16)
  ) {
    return false
  }
  for (const key of [
    'filesScrollTop',
    'editorScrollTop',
    'editorReadScrollTop',
    'documentScrollTop',
    'documentScrollLeft',
    'imageScrollTop',
    'imageScrollLeft',
  ] as const) {
    if (!optionalNumberInRange(value[key], 0)) return false
  }
  return true
}

function isValidPaneUiMap(value: unknown): value is Record<string, PaneUiState> {
  if (!isRecord(value)) return false
  return Object.values(value).every(isValidPaneUiState)
}

/** Structural validation shared by the Host store and the Client bootstrap. */
export function isValidPersistedState(value: unknown): value is PersistedWorkbenchState {
  return (
    isRecord(value)
    && value.schemaVersion === SCHEMA_VERSION
    && hasValidStateBody(value)
    && isValidWorkbenchSettings(value.settings)
    && hasValidWorkspaceNumbering(value)
    && isValidPaneUiMap(value.paneUi)
  )
}

function resolved(value: unknown, workspaceRoot: string): unknown {
  if (typeof value !== 'string') return value
  return value.startsWith('/') ? normalizeAbsolutePath(value) : resolveLegacyWorkbenchPath(value, workspaceRoot)
}

/**
 * Schema 11 gives every workspace a durable, non-reused display/ownership
 * number. Old states already persist each window's workspace membership in
 * `pages[].layout`; assigning numbers in page order only adds the stable
 * coordinate and the next-number cursor without moving any window.
 */
function withWorkspaceNumbering(
  value: Record<string, unknown>,
  additions: Record<string, unknown> = {},
): Record<string, unknown> {
  const pages = Array.isArray(value.pages) ? value.pages as Record<string, unknown>[] : []
  return upgradeTerminalTabs({
    ...value,
    ...additions,
    schemaVersion: SCHEMA_VERSION,
    pages: pages.map((page, index) => ({ ...page, workspaceNo: index + 1 })),
    nextWorkspaceNo: pages.length + 1,
  })
}

/**
 * Schema 13 gives every terminal window front-end tab pages. Existing window
 * fields become the one visible page, keyed by its pane id so an already-held
 * local PTY / DSH terminal binding keeps the same runtime identity.
 */
function upgradeTerminalTabs(value: Record<string, unknown>): Record<string, unknown> {
  const rawApps = isRecord(value.apps) ? value.apps : {}
  const paneByApp = new Map<string, string>()
  if (isRecord(value.panes)) {
    for (const [paneId, pane] of Object.entries(value.panes)) {
      if (!isRecord(pane) || typeof pane.appId !== 'string') continue
      if (!paneByApp.has(pane.appId)) paneByApp.set(pane.appId, paneId)
    }
  }
  const apps: Record<string, unknown> = {}
  for (const [id, raw] of Object.entries(rawApps)) {
    if (!isRecord(raw)) {
      apps[id] = raw
      continue
    }
    const app: Record<string, unknown> = { ...raw }
    if (app.kind === 'terminal' || app.kind === 'dsh-terminal') {
      const tabId = paneByApp.get(id) ?? id
      const tab: Record<string, unknown> = { id: tabId, kind: app.kind }
      for (const key of ['title', 'directory', 'sessionId', 'dshTerminalId', 'dshShellPath']) {
        if (app[key] !== undefined) tab[key] = app[key]
      }
      app.terminalTabs = [tab]
      app.activeTerminalTabId = tabId
    }
    apps[id] = app
  }
  return { ...value, apps }
}

/**
 * Upgrade schema 1 (0.2.0), schema 2 (0.3.0), schema 3 (0.4.0), schema 4
 * (0.5.0) and schema 5 (0.6.0) state. Earlier editor paths and document keys were relative to the
 * workspace root; schema 4 rewrites them to absolute paths and seeds each local
 * window's own directory context with that former global root. Schema 4 only
 * needs a version bump because its shapes remain valid. Schema 5 stored the
 * image app and per-window Markdown mode; schema 6 adds the document app kind
 * and editorSettings defaults. Schema 7 adds pane view state, schema 8 adds
 * DSH-native terminal/session routing fields, schema 9 adds browser windows,
 * schema 10 adds the optional local HTML preview fields on a browser app.
 * Schema 11 adds stable workspace numbers and a non-reusing number cursor.
 * Schema 12 adds the unified workbench settings (idle unloading, console,
 * file-window defaults and keymap overrides); missing settings get defaults
 * and existing layout/window/document/view state is preserved.
 * Schema 13 adds front-end terminal tab pages; each existing terminal window
 * keeps its pane id as the stable single page/runtime identity.
 */
export function migratePersistedState(value: unknown): PersistedWorkbenchState | null {
  if (isValidPersistedState(value)) return value
  if (!isRecord(value)) return null
  const defaultSettings = createDefaultWorkbenchSettings()
  if (value.schemaVersion === 12) {
    const upgraded = upgradeTerminalTabs({
      ...value,
      schemaVersion: SCHEMA_VERSION,
      settings: isValidWorkbenchSettings(value.settings)
        ? value.settings
        : defaultSettings,
    })
    return isValidPersistedState(upgraded) ? upgraded : null
  }
  if (value.schemaVersion === 11) {
    const upgraded = upgradeTerminalTabs({
      ...value,
      schemaVersion: SCHEMA_VERSION,
      settings: isValidWorkbenchSettings(value.settings)
        ? value.settings
        : defaultSettings,
    })
    return isValidPersistedState(upgraded) ? upgraded : null
  }
  if (
    value.schemaVersion === 7
    || value.schemaVersion === 8
    || value.schemaVersion === 9
    || value.schemaVersion === 10
  ) {
    const upgraded = withWorkspaceNumbering(value, {
      settings: isValidWorkbenchSettings(value.settings)
        ? value.settings
        : defaultSettings,
    })
    return isValidPersistedState(upgraded) ? upgraded : null
  }
  if (value.schemaVersion === 6) {
    if (!hasValidStateBody(value, true, false)) return null
    const upgraded = withWorkspaceNumbering(value, {
      paneUi: {},
      settings: defaultSettings,
    })
    return isValidPersistedState(upgraded) ? upgraded : null
  }
  if (value.schemaVersion === 4 || value.schemaVersion === 5) {
    if (!hasValidStateBody(value, false, false)) return null
    const existing = isValidEditorSettings(value.editorSettings)
      ? value.editorSettings
      : DEFAULT_EDITOR_SETTINGS
    const upgraded = withWorkspaceNumbering(value, {
      editorSettings: existing,
      paneUi: {},
      settings: defaultSettings,
    })
    return isValidPersistedState(upgraded) ? upgraded : null
  }
  if (value.schemaVersion !== 1 && value.schemaVersion !== 2 && value.schemaVersion !== 3) return null
  const schema = value.schemaVersion
  if (!hasCanvasShape(value, schema === 3)) return null
  if (schema === 1 && value.modeEnabled !== undefined) return null
  if (schema !== 1 && typeof value.modeEnabled !== 'boolean') return null
  if (!Object.values(value.apps as Record<string, unknown>).every(isLegacyApp)) return null

  const workspaceRoot = normalizeAbsolutePath(value.workspaceRoot as string)
  const migratedApps: Record<string, unknown> = {}
  for (const [id, raw] of Object.entries(value.apps as Record<string, Record<string, unknown>>)) {
    const app: Record<string, unknown> = { ...raw }
    if (app.kind === 'files') {
      app.fileRoot = workspaceRoot
      app.showHidden = false
    } else if (app.kind === 'editor') {
      if (typeof app.filePath === 'string') {
        const absolute = resolved(app.filePath, workspaceRoot) as string
        app.filePath = absolute
        app.directory = parentDirectory(absolute)
      } else {
        app.directory = workspaceRoot
      }
    } else if (app.kind === 'terminal') {
      app.directory = workspaceRoot
    }
    migratedApps[id] = app
  }

  const migratedDocuments: Record<string, unknown> = {}
  for (const [oldPath, raw] of Object.entries(
    value.documents as Record<string, Record<string, unknown>>,
  )) {
    const absolute = resolved(oldPath, workspaceRoot) as string
    migratedDocuments[absolute] = { ...raw, path: absolute }
  }

  const upgraded = withWorkspaceNumbering({
    ...(value as unknown as PersistedWorkbenchState),
    editorSettings: DEFAULT_EDITOR_SETTINGS,
    paneUi: {},
    workspaceRoot,
    modeEnabled: schema === 1 ? false : (value.modeEnabled as boolean),
    apps: migratedApps as PersistedWorkbenchState['apps'],
    documents: migratedDocuments as PersistedWorkbenchState['documents'],
  }, {
    settings: defaultSettings,
  })
  return isValidPersistedState(upgraded) ? upgraded : null
}
