import type { BlankTailTarget, SnapZone, WorkbenchState } from '../../shared/types'
import {
  collectPaneIds,
  snapZoneAtPoint,
  type ViewportRect,
} from './state/layout'
import { workbenchReducer } from './state/workbench'

export interface DropTarget {
  pageId: string
  /** Null only for a whole-workspace drop into an empty workspace. */
  paneId: string | null
  zone: SnapZone
  blankTail?: BlankTailTarget
}

export interface DropProbe {
  drop: DropTarget | null
  pendingPageId: string | null
}

interface DropGeometryPane {
  paneId: string
  rect: ViewportRect
}

interface DropGeometryTail {
  kind: BlankTailTarget['kind']
  id: string
  rect: ViewportRect
}

interface DropGeometryTab {
  pageId: string
  rect: ViewportRect
}

/**
 * Fixed hit-test frame captured when a drag begins. Preview reflows move the
 * real panes, so probing the live DOM would feed the preview back into target
 * selection and could oscillate between windows under the pointer.
 */
export interface DropGeometry {
  activePageId: string
  emptyPage: boolean
  pageRect: ViewportRect | null
  panes: readonly DropGeometryPane[]
  tails: readonly DropGeometryTail[]
  tabs: readonly DropGeometryTab[]
}

function viewportRect(element: Element): ViewportRect | null {
  const rect = element.getBoundingClientRect()
  if (![rect.left, rect.top, rect.width, rect.height].every(Number.isFinite)) return null
  return {
    left: rect.left,
    top: rect.top,
    width: Math.max(0, rect.width),
    height: Math.max(0, rect.height),
  }
}

function contains(rect: ViewportRect, x: number, y: number): boolean {
  return x >= rect.left
    && x <= rect.left + rect.width
    && y >= rect.top
    && y <= rect.top + rect.height
}

/**
 * Snapshot the active workspace's logical layout geometry before a drag
 * preview is applied. Pane anchors, not live portal hosts, are authoritative:
 * a host may still be mid-animation while its anchor already holds the final
 * layout box.
 */
export function captureDropGeometry(root: HTMLElement, state: WorkbenchState): DropGeometry | null {
  const page = state.pages.find((candidate) => candidate.id === state.activePageId)
  if (!page) return null

  const tabs: DropGeometryTab[] = []
  for (const element of root.querySelectorAll<HTMLElement>('[data-workspace-tab-id]')) {
    const pageId = element.dataset.workspaceTabId
    const rect = viewportRect(element)
    if (pageId && rect) tabs.push({ pageId, rect })
  }

  const pageElement = [...root.querySelectorAll<HTMLElement>('[data-page-id]')]
    .find((element) => element.dataset.pageId === page.id) ?? null
  const pageRect = pageElement ? viewportRect(pageElement) : null
  const paneIds = collectPaneIds(page.layout)
  const activePanes = new Set(paneIds)
  const panes: DropGeometryPane[] = []
  if (page.layout) {
    const layer = root.querySelector<HTMLElement>('.pane-layer')
    const layerRect = layer ? viewportRect(layer) : null
    const anchors = new Map<string, HTMLElement>()
    for (const element of pageElement?.querySelectorAll<HTMLElement>('[data-pane-anchor]') ?? []) {
      const paneId = element.dataset.paneAnchor
      if (paneId) anchors.set(paneId, element)
    }
    for (const paneId of paneIds) {
      const anchor = anchors.get(paneId)
      const rect = paneId === state.expandedPaneId
        ? layerRect
        : anchor ? viewportRect(anchor) : null
      if (rect) panes.push({ paneId, rect })
    }
  }

  const tails: DropGeometryTail[] = []
  for (const element of root.querySelectorAll<HTMLElement>('[data-blank-tail-id]')) {
    const kind = element.dataset.blankTailKind
    const id = element.dataset.blankTailId
    if ((kind !== 'pane' && kind !== 'split') || !id) continue
    const rect = viewportRect(element)
    if (!rect || rect.height <= 4) continue
    const paneFrame = element.closest<HTMLElement>('[data-pane-frame]')
    const ownerPage = element.closest<HTMLElement>('[data-page-id]')
    const belongs = paneFrame
      ? Boolean(paneFrame.dataset.paneFrame && activePanes.has(paneFrame.dataset.paneFrame))
      : Boolean(ownerPage && ownerPage.dataset.pageId === page.id)
    if (belongs) tails.push({ kind, id, rect })
  }

  return {
    activePageId: page.id,
    emptyPage: page.layout === null,
    pageRect,
    panes,
    tails,
    tabs,
  }
}

/**
 * Resolve a drag target solely from the fixed geometry snapshot. Workspace
 * tabs have priority, then visible blank tails, then the four directional
 * regions of each original window; the dragged pane cannot target itself.
 */
export function probeDropTarget(
  geometry: DropGeometry,
  clientX: number,
  clientY: number,
  draggedPaneId: string,
): DropProbe {
  const tab = geometry.tabs.find((candidate) =>
    candidate.pageId !== geometry.activePageId && contains(candidate.rect, clientX, clientY),
  )
  if (tab) return { drop: null, pendingPageId: tab.pageId }

  const tail = geometry.tails.find((candidate) => contains(candidate.rect, clientX, clientY))
  if (tail) {
    return {
      drop: {
        pageId: geometry.activePageId,
        paneId: null,
        zone: 'fill',
        blankTail: { kind: tail.kind, id: tail.id },
      },
      pendingPageId: null,
    }
  }

  const pane = geometry.panes.find((candidate) =>
    candidate.paneId !== draggedPaneId && contains(candidate.rect, clientX, clientY),
  )
  if (pane) {
    return {
      drop: {
        pageId: geometry.activePageId,
        paneId: pane.paneId,
        zone: snapZoneAtPoint(clientX, clientY, pane.rect),
      },
      pendingPageId: null,
    }
  }

  if (
    geometry.emptyPage
    && geometry.pageRect
    && contains(geometry.pageRect, clientX, clientY)
  ) {
    return {
      drop: {
        pageId: geometry.activePageId,
        paneId: null,
        zone: 'fill',
      },
      pendingPageId: null,
    }
  }
  return { drop: null, pendingPageId: null }
}

export function sameDropTarget(
  previous: DropTarget | null,
  next: DropTarget | null,
): boolean {
  if (previous === next) return true
  if (!previous || !next) return false
  return previous.pageId === next.pageId
    && previous.paneId === next.paneId
    && previous.zone === next.zone
    && previous.blankTail?.kind === next.blankTail?.kind
    && previous.blankTail?.id === next.blankTail?.id
}

/**
 * Compute the complete layout shown while dragging. Applying the same reducer
 * as the eventual drop guarantees the preview and committed layouts match.
 * Returning null means the original layout is already the release result.
 */
export function previewStateForDrop(
  baseState: WorkbenchState,
  paneId: string,
  drop: DropTarget | null,
): WorkbenchState | null {
  if (!drop) return null
  const next = drop.blankTail
    ? workbenchReducer(baseState, {
        type: 'movePaneToBlankTail',
        paneId,
        targetPageId: drop.pageId,
        target: drop.blankTail,
      })
    : workbenchReducer(baseState, {
        type: 'movePane',
        paneId,
        targetPageId: drop.pageId,
        targetPaneId: drop.paneId,
        zone: drop.zone,
      })
  return next === baseState ? null : next
}
