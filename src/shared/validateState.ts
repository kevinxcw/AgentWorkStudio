import {
  LEGACY_SCHEMA_VERSIONS,
  SCHEMA_VERSION,
  type AppKind,
  type PersistedWorkbenchState,
} from './types.js'
import { normalizeAbsolutePath, parentDirectory, resolveLegacyWorkbenchPath } from './paths.js'

const APP_KINDS = new Set<AppKind>(['files', 'editor', 'terminal', 'session', 'dsh-page'])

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
  return true
}

function isLegacyApp(value: unknown): boolean {
  if (!isRecord(value) || !isCommonApp(value)) return false
  if (value.kind === 'session') return typeof value.sessionId === 'string' && value.sessionId.length > 0
  if (value.kind === 'dsh-page') return typeof value.panelId === 'string' && value.panelId.length > 0
  return value.filePath === undefined || typeof value.filePath === 'string'
}

/**
 * Schema 4 makes paths absolute because every files/editor/terminal window can
 * now carry its own directory context. A current files window must own a root
 * and an explicit hidden-file preference; editors/terminals must own a
 * directory so their title context and new-window defaults are deterministic.
 */
function isCurrentApp(value: unknown): boolean {
  if (!isRecord(value) || !isCommonApp(value)) return false
  if (value.kind === 'session') {
    return (
      typeof value.sessionId === 'string' &&
      value.sessionId.length > 0 &&
      (value.directory === undefined || isAbsolutePath(value.directory))
    )
  }
  if (value.kind === 'dsh-page') return typeof value.panelId === 'string' && value.panelId.length > 0
  if (value.kind === 'files') {
    return isAbsolutePath(value.fileRoot) && typeof value.showHidden === 'boolean'
  }
  if (value.filePath !== undefined && !isAbsolutePath(value.filePath)) return false
  return isAbsolutePath(value.directory)
}

/** Structural validation shared by the Host store and the Client bootstrap. */
export function isValidPersistedState(value: unknown): value is PersistedWorkbenchState {
  return (
    isRecord(value) &&
    value.schemaVersion === SCHEMA_VERSION &&
    typeof value.modeEnabled === 'boolean' &&
    hasCanvasShape(value, true) &&
    Object.values(value.apps as Record<string, unknown>).every(isCurrentApp)
  )
}

function resolved(value: unknown, workspaceRoot: string): unknown {
  if (typeof value !== 'string') return value
  return value.startsWith('/') ? normalizeAbsolutePath(value) : resolveLegacyWorkbenchPath(value, workspaceRoot)
}

/**
 * Upgrade schema 1 (0.2.0), schema 2 (0.3.0) and schema 3 (0.4.0) state. Older
 * editor paths and document keys were relative to the workspace root; schema 4
 * rewrites them to absolute paths and seeds each local window's own directory
 * context with that former global root. No pane/app identity is changed.
 */
export function migratePersistedState(value: unknown): PersistedWorkbenchState | null {
  if (isValidPersistedState(value)) return value
  if (!isRecord(value) || !LEGACY_SCHEMA_VERSIONS.includes(value.schemaVersion as 1 | 2 | 3)) {
    return null
  }
  const schema = value.schemaVersion as 1 | 2 | 3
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

  return {
    ...(value as unknown as PersistedWorkbenchState),
    schemaVersion: SCHEMA_VERSION,
    workspaceRoot,
    modeEnabled: schema === 1 ? false : (value.modeEnabled as boolean),
    apps: migratedApps as PersistedWorkbenchState['apps'],
    documents: migratedDocuments as PersistedWorkbenchState['documents'],
  }
}
