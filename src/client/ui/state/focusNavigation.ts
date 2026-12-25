import type { LayoutNode } from '../../../shared/types'
import {
  COLLAPSED_PANE_HEIGHT,
  DEFAULT_LAYOUT_VIEWPORT,
  fullyCollapsedHeight,
  SPLIT_HANDLE_SIZE,
  type LayoutViewportSize,
} from './layout'

export type FocusDirection = 'up' | 'down' | 'left' | 'right'

export interface FocusPaneRect {
  paneId: string
  left: number
  top: number
  width: number
  height: number
}

/**
 * Normal-layout rectangles for focus navigation. Hidden-by-fullscreen panes
 * still have their underlying slots here so Option/Alt+Arrow can leave a
 * fullscreen window deterministically. Collapsed slots are their 36px title
 * bars, matching the rendered chrome.
 */
export function collectFocusPaneRects(
  node: LayoutNode,
  collapsed: ReadonlySet<string>,
  viewport: LayoutViewportSize = DEFAULT_LAYOUT_VIEWPORT,
): FocusPaneRect[] {
  const rects: FocusPaneRect[] = []

  const visit = (current: LayoutNode, x: number, y: number, width: number, height: number): void => {
    if (current.type === 'pane') {
      const visibleHeight = collapsed.has(current.paneId)
        ? Math.min(COLLAPSED_PANE_HEIGHT, height)
        : height
      rects.push({
        paneId: current.paneId,
        left: x,
        top: y,
        width: Math.max(0, width),
        height: Math.max(0, visibleHeight),
      })
      return
    }
    if (current.direction === 'row') {
      const contentWidth = Math.max(0, width - SPLIT_HANDLE_SIZE)
      const firstWidth = contentWidth * current.ratio
      visit(current.first, x, y, firstWidth, height)
      visit(current.second, x + firstWidth + SPLIT_HANDLE_SIZE, y, contentWidth - firstWidth, height)
      return
    }
    const contentHeight = Math.max(0, height - SPLIT_HANDLE_SIZE)
    const firstFixed = fullyCollapsedHeight(current.first, collapsed)
    const secondFixed = fullyCollapsedHeight(current.second, collapsed)
    if (firstFixed !== null && secondFixed !== null) {
      visit(current.first, x, y, width, firstFixed)
      visit(current.second, x, y + firstFixed + SPLIT_HANDLE_SIZE, width, secondFixed)
      return
    }
    if (firstFixed !== null) {
      visit(current.first, x, y, width, firstFixed)
      visit(
        current.second,
        x,
        y + firstFixed + SPLIT_HANDLE_SIZE,
        width,
        Math.max(0, contentHeight - firstFixed),
      )
      return
    }
    if (secondFixed !== null) {
      const firstHeight = Math.max(0, contentHeight - secondFixed)
      visit(current.first, x, y, width, firstHeight)
      visit(current.second, x, y + firstHeight + SPLIT_HANDLE_SIZE, width, secondFixed)
      return
    }
    const firstHeight = contentHeight * current.ratio
    visit(current.first, x, y, width, firstHeight)
    visit(current.second, x, y + firstHeight + SPLIT_HANDLE_SIZE, width, contentHeight - firstHeight)
  }

  visit(node, 0, 0, Math.max(1, viewport.width), Math.max(1, viewport.height))
  return rects
}

interface CenterRect extends FocusPaneRect {
  centerX: number
  centerY: number
  right: number
  bottom: number
}

function withCenters(rect: FocusPaneRect): CenterRect {
  return {
    ...rect,
    centerX: rect.left + rect.width / 2,
    centerY: rect.top + rect.height / 2,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
  }
}

function intervalGap(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  if (aEnd < bStart) return bStart - aEnd
  if (bEnd < aStart) return aStart - bEnd
  return 0
}

function entryPane(rects: CenterRect[], direction: FocusDirection): CenterRect | null {
  const sorted = [...rects].sort((a, b) => {
    if (direction === 'right') return b.right - a.right || a.top - b.top || a.left - b.left
    if (direction === 'left') return a.left - b.left || a.top - b.top || a.right - b.right
    if (direction === 'down') return b.bottom - a.bottom || a.left - b.left || a.top - b.top
    return a.top - b.top || a.left - b.left || a.bottom - b.bottom
  })
  return sorted[0] ?? null
}

/**
 * Pick the nearest visible pane centre in the requested direction. Candidates
 * entirely across a shared edge win; edge gaps and orthogonal offsets break
 * ties. No wrapping and no jumping across workspaces/into fullscreen-hidden
 * views. Starting with no focus enters from the corresponding canvas edge.
 */
export function pickDirectionalFocus(
  rects: readonly FocusPaneRect[],
  currentPaneId: string | null,
  direction: FocusDirection,
): string | null {
  if (rects.length === 0) return null
  const centers = rects.map(withCenters)
  const current = currentPaneId
    ? centers.find((rect) => rect.paneId === currentPaneId) ?? null
    : null
  if (!current) return entryPane(centers, direction)?.paneId ?? null

  let best: { rect: CenterRect; score: number } | null = null
  for (const candidate of centers) {
    if (candidate.paneId === current.paneId) continue
    let primaryGap: number
    let orthogonalGap: number
    let centerDelta: number
    if (direction === 'right') {
      if (candidate.centerX <= current.centerX + 0.01) continue
      primaryGap = Math.max(0, candidate.left - current.right)
      orthogonalGap = intervalGap(current.top, current.bottom, candidate.top, candidate.bottom)
      centerDelta = Math.abs(candidate.centerY - current.centerY)
    } else if (direction === 'left') {
      if (candidate.centerX >= current.centerX - 0.01) continue
      primaryGap = Math.max(0, current.left - candidate.right)
      orthogonalGap = intervalGap(current.top, current.bottom, candidate.top, candidate.bottom)
      centerDelta = Math.abs(candidate.centerY - current.centerY)
    } else if (direction === 'down') {
      if (candidate.centerY <= current.centerY + 0.01) continue
      primaryGap = Math.max(0, candidate.top - current.bottom)
      orthogonalGap = intervalGap(current.left, current.right, candidate.left, candidate.right)
      centerDelta = Math.abs(candidate.centerX - current.centerX)
    } else {
      if (candidate.centerY >= current.centerY - 0.01) continue
      primaryGap = Math.max(0, current.top - candidate.bottom)
      orthogonalGap = intervalGap(current.left, current.right, candidate.left, candidate.right)
      centerDelta = Math.abs(candidate.centerX - current.centerX)
    }
    const score = primaryGap + orthogonalGap * 2 + centerDelta * 0.001
    if (
      !best
      || score < best.score - 0.001
      || (
        Math.abs(score - best.score) <= 0.001
        && (
          candidate.top < best.rect.top - 0.01
          || (
            Math.abs(candidate.top - best.rect.top) <= 0.01
            && (
              candidate.left < best.rect.left - 0.01
              || (
                Math.abs(candidate.left - best.rect.left) <= 0.01
                && candidate.paneId.localeCompare(best.rect.paneId) < 0
              )
            )
          )
        )
      )
    ) {
      best = { rect: candidate, score }
    }
  }
  return best?.rect.paneId ?? null
}

export function directionalFocusPane(
  layout: LayoutNode,
  collapsed: ReadonlySet<string>,
  currentPaneId: string | null,
  direction: FocusDirection,
  viewport: LayoutViewportSize = DEFAULT_LAYOUT_VIEWPORT,
): string | null {
  return pickDirectionalFocus(
    collectFocusPaneRects(layout, collapsed, viewport),
    currentPaneId,
    direction,
  )
}
