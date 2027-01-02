import type { AppInstance, WorkbenchState } from '../../../shared/types'
import { collectPaneIds } from './layout'

/** Windows whose primary text surface should take keyboard focus after a shortcut switch. */
export function isShortcutEditableApp(app: AppInstance | undefined): boolean {
  return app?.kind === 'editor'
    || app?.kind === 'terminal'
    || app?.kind === 'dsh-terminal'
    || app?.kind === 'session'
}

/**
 * Pane that a workspace shortcut should hand keyboard focus to. The active
 * page's remembered focus wins. A workspace without runtime focus memory
 * (after a restart, for example) falls back to its first visible editable
 * window, then to its first visible window for the focus ring.
 */
export function preferredShortcutPane(state: WorkbenchState): string | null {
  const page = state.pages.find((candidate) => candidate.id === state.activePageId)
  if (!page?.layout) return null
  const panes = collectPaneIds(page.layout)
  const collapsed = new Set(state.collapsedPaneIds)
  const visible = panes.filter((paneId) => !collapsed.has(paneId))
  if (state.focusedPaneId && visible.includes(state.focusedPaneId)) return state.focusedPaneId
  const editable = visible.find((paneId) => {
    const pane = state.panes[paneId]
    return isShortcutEditableApp(pane ? state.apps[pane.appId] : undefined)
  })
  return editable ?? visible[0] ?? null
}

export interface PaneEditFocusRequest {
  paneId: string
  nonce: number
}

let currentRequest: PaneEditFocusRequest | null = null
let requestNonce = 0
const listeners = new Set<(request: PaneEditFocusRequest) => void>()

/** Ask the target pane's primary text surface to take DOM focus. */
export function requestPaneEditFocus(paneId: string): PaneEditFocusRequest {
  const request = { paneId, nonce: ++requestNonce }
  currentRequest = request
  for (const listener of [...listeners]) listener(request)
  return request
}

/** Drop a request the user has invalidated (another key, pointer press or switch). */
export function cancelPaneEditFocus(): void {
  currentRequest = null
}

export function getPaneEditFocusRequest(): PaneEditFocusRequest | null {
  return currentRequest
}

export function consumePaneEditFocus(nonce: number): void {
  if (currentRequest?.nonce === nonce) currentRequest = null
}

export function subscribePaneEditFocus(
  listener: (request: PaneEditFocusRequest) => void,
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
