import {
  LEGACY_SCHEMA_VERSIONS,
  SCHEMA_VERSION,
  type AppKind,
  type PersistedWorkbenchState,
} from './types.js'

const APP_KINDS = new Set<AppKind>(['files', 'editor', 'terminal', 'session', 'dsh-page'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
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

function isApp(value: unknown): boolean {
  if (!isRecord(value) || typeof value.id !== 'string' || !APP_KINDS.has(value.kind as AppKind)) {
    return false
  }
  if (value.kind === 'session') return typeof value.sessionId === 'string' && value.sessionId.length > 0
  if (value.kind === 'dsh-page') return typeof value.panelId === 'string' && value.panelId.length > 0
  return value.filePath === undefined || typeof value.filePath === 'string'
}

/** The schema-independent shape shared by the current and legacy workbench states. */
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
        page.layout === null ? allowEmptyLayouts : isLayoutNode(page.layout),
    )
  ) {
    return false
  }
  if (!value.pages.some((page) => isRecord(page) && page.id === value.activePageId)) return false
  if (!Object.values(value.panes).every((pane) => isRecord(pane) && typeof pane.appId === 'string')) return false
  if (!Object.values(value.apps).every(isApp)) return false
  return true
}

/** Structural validation shared by the Host store and the Client bootstrap. */
export function isValidPersistedState(value: unknown): value is PersistedWorkbenchState {
  return (
    isRecord(value) &&
    value.schemaVersion === SCHEMA_VERSION &&
    typeof value.modeEnabled === 'boolean' &&
    hasCanvasShape(value, true)
  )
}

/**
 * Schema 1 (0.2.0) had file/editor/terminal pages only and no mode. Schema 2
 * (0.3.0) added the global mode and DSH-backed windows. Schema 3 adds empty
 * workspaces and tiled multi-window arrangements without changing any of the
 * existing pane/app data, so both earlier shapes migrate losslessly.
 */
export function migratePersistedState(value: unknown): PersistedWorkbenchState | null {
  if (isValidPersistedState(value)) return value
  if (!isRecord(value) || !LEGACY_SCHEMA_VERSIONS.includes(value.schemaVersion as 1 | 2)) return null
  if (!hasCanvasShape(value, false)) return null
  if (value.schemaVersion === 2 && typeof value.modeEnabled !== 'boolean') return null
  const modeEnabled = value.schemaVersion === 2 ? value.modeEnabled === true : false
  return {
    ...(value as unknown as PersistedWorkbenchState),
    schemaVersion: SCHEMA_VERSION,
    modeEnabled,
  }
}
