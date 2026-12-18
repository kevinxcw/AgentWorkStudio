import { SCHEMA_VERSION, type PersistedWorkbenchState } from './types.js'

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

/** Structural validation shared by the Host store and the Client bootstrap. */
export function isValidPersistedState(value: unknown): value is PersistedWorkbenchState {
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION) return false
  if (typeof value.workspaceRoot !== 'string' || !Array.isArray(value.pages) || value.pages.length === 0) {
    return false
  }
  if (typeof value.activePageId !== 'string' || !isRecord(value.panes) || !isRecord(value.apps)) return false
  if (!isRecord(value.documents)) return false
  if (!value.pages.every((page) => isRecord(page) && typeof page.id === 'string' && typeof page.name === 'string' && isLayoutNode(page.layout))) {
    return false
  }
  if (!value.pages.some((page) => isRecord(page) && page.id === value.activePageId)) return false
  return true
}
