import type { BlankTailTarget, SnapZone, WorkbenchState } from '../../shared/types'
import {
  collectPaneIds,
  snapPreviewRect,
  snapZoneAtPoint,
  type ViewportRect,
} from './state/layout'

export interface DropTarget {
  pageId: string
  /** Null only for a whole-workspace drop into an empty workspace. */
  paneId: string | null
  zone: SnapZone
  blankTail?: BlankTailTarget
  preview: ViewportRect
}

export interface DropProbe {
  drop: DropTarget | null
  pendingPageId: string | null
}

function noDrop(): DropProbe {
  return { drop: null, pendingPageId: null }
}

/**
 * Resolve the workspace that owns a pane by its logical placement, never by
 * DOM ancestry. Live panes are portaled into `.pane-layer`, outside the
 * `.page-surface` element that holds their layout anchors.
 */
function pageForPane(state: WorkbenchState, paneId: string) {
  return state.pages.find((page) => collectPaneIds(page.layout).includes(paneId))
}

/**
 * Resolve what is under the pointer during a tiling drag. Workspace tabs are
 * not drop targets: dwelling on one activates that workspace so the following
 * pointer move can hit one of its real windows. A leaf is hit by its complete
 * rectangle; its center splits the area into four directional zones.
 */
export function probeDropTarget(
  state: WorkbenchState,
  clientX: number,
  clientY: number,
  draggedPaneId: string,
  elementAtPoint: (x: number, y: number) => Element | null = (x, y) =>
    document.elementFromPoint(x, y),
): DropProbe {
  const element = elementAtPoint(clientX, clientY)
  if (!element) return noDrop()

  const tab = element.closest<HTMLElement>('[data-workspace-tab-id]')
  if (tab) {
    const pageId = tab.dataset.workspaceTabId
    return pageId && pageId !== state.activePageId ? { drop: null, pendingPageId: pageId } : noDrop()
  }

  const pageElement = element.closest<HTMLElement>('[data-snap-workspace-id]')
  const paneElement = element.closest<HTMLElement>('[data-snap-pane-id]')
  const tailElement = element.closest<HTMLElement>('[data-blank-tail-id]')
  const paneTailId =
    tailElement?.dataset.blankTailKind === 'pane' ? tailElement.dataset.blankTailId : undefined

  const page =
    (pageElement?.dataset.snapWorkspaceId
      ? state.pages.find((candidate) => candidate.id === pageElement.dataset.snapWorkspaceId)
      : undefined) ??
    (paneElement?.dataset.snapPaneId ? pageForPane(state, paneElement.dataset.snapPaneId) : undefined) ??
    (paneTailId ? pageForPane(state, paneTailId) : undefined)

  if (!page || page.id !== state.activePageId) return noDrop()

  if (tailElement && page) {
    const kind = tailElement.dataset.blankTailKind
    const id = tailElement.dataset.blankTailId
    const rect = tailElement.getBoundingClientRect()
    const belongsToPage =
      kind === 'pane'
        ? id === paneTailId
        : Boolean(pageElement && pageElement.contains(tailElement))
    if ((kind === 'pane' || kind === 'split') && id && belongsToPage && rect.height > 4) {
      return {
        drop: {
          pageId: page.id,
          paneId: null,
          zone: 'fill',
          blankTail: { kind, id },
          preview: {
            left: rect.left,
            top: rect.top,
            width: Math.max(0, rect.width),
            height: Math.max(0, rect.height),
          },
        },
        pendingPageId: null,
      }
    }
  }

  if (paneElement) {
    const targetPaneId = paneElement.dataset.snapPaneId
    if (!targetPaneId || targetPaneId === draggedPaneId) return noDrop()
    const rect = paneElement.getBoundingClientRect()
    const zone = snapZoneAtPoint(clientX, clientY, rect)
    return {
      drop: {
        pageId: page.id,
        paneId: targetPaneId,
        zone,
        preview: snapPreviewRect(rect, zone),
      },
      pendingPageId: null,
    }
  }

  if (page.layout === null) {
    const rect = pageElement?.getBoundingClientRect()
    if (!rect) return noDrop()
    const inset = 8
    return {
      drop: {
        pageId: page.id,
        paneId: null,
        zone: 'fill',
        preview: {
          left: rect.left + inset,
          top: rect.top + inset,
          width: Math.max(0, rect.width - inset * 2),
          height: Math.max(0, rect.height - inset * 2),
        },
      },
      pendingPageId: null,
    }
  }
  return noDrop()
}
