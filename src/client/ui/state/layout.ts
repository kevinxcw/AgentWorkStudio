import type {
  BlankTailTarget,
  LayoutNode,
  SnapZone,
  SplitDirection,
  SplitNode,
} from '../../../shared/types'

export const MIN_RATIO = 0.08
export const MAX_RATIO = 0.92
/** Outer height of a rolled-up pane, including its top and bottom borders. */
export const COLLAPSED_PANE_HEIGHT = 36
/** Must match `.split-handle.is-horizontal { height: ... }` in styles.css. */
export const SPLIT_HANDLE_SIZE = 9
/** Deterministic fallback for pure reducer calls without a mounted canvas. */
export const DEFAULT_LAYOUT_VIEWPORT = { width: 1200, height: 900 } as const

export interface LayoutViewportSize {
  width: number
  height: number
}

export function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio))
}

export function collectPaneIds(node: LayoutNode | null | undefined): string[] {
  if (!node) return []
  if (node.type === 'pane') return [node.paneId]
  return [...collectPaneIds(node.first), ...collectPaneIds(node.second)]
}

/**
 * Whether each leaf may render its own blank tail. Mirrors the rendering
 * rule: a leaf gets a tail at the root or as a direct child of a row split;
 * leaves inside a vertical stack do not, because their fixed 36px track has
 * no room below the rolled-up title bar.
 */
export function paneLeafTailPermissions(
  node: LayoutNode | null | undefined,
  allowLeafTail = true,
): Map<string, boolean> {
  const permissions = new Map<string, boolean>()
  const visit = (current: LayoutNode | null | undefined, allowed: boolean): void => {
    if (!current) return
    if (current.type === 'pane') {
      permissions.set(current.paneId, allowed)
      return
    }
    const childrenAllowed = current.direction === 'row'
    visit(current.first, childrenAllowed)
    visit(current.second, childrenAllowed)
  }
  visit(node, allowLeafTail)
  return permissions
}

export function collectSplitIds(node: LayoutNode | null | undefined): string[] {
  if (!node) return []
  if (node.type === 'pane') return []
  return [node.id, ...collectSplitIds(node.first), ...collectSplitIds(node.second)]
}

/**
 * The height a subtree needs when every window below it is rolled up to its
 * title bar, or null when at least one window is still open. Column stacks add
 * their children and resizer; a row uses its tallest column.
 *
 * Rendering uses this only to fix the track of a fully collapsed child inside
 * a vertical stack. Flexible siblings and explicit tail rows absorb all other
 * height, so a vertical column with any expanded window has no blank tail.
 */
export function fullyCollapsedHeight(
  node: LayoutNode | null | undefined,
  collapsed: ReadonlySet<string>,
): number | null {
  if (!node) return null
  if (node.type === 'pane') return collapsed.has(node.paneId) ? COLLAPSED_PANE_HEIGHT : null
  const first = fullyCollapsedHeight(node.first, collapsed)
  const second = fullyCollapsedHeight(node.second, collapsed)
  if (first === null || second === null) return null
  return node.direction === 'column'
    ? first + SPLIT_HANDLE_SIZE + second
    : Math.max(first, second)
}

export interface SplitGridTracks {
  columns: string
  rows: string
}

/**
 * CSS Grid tracks for a split. A vertical stack removes collapsed children
 * from the flexible pool; if exactly one child remains flexible it gets `1fr`
 * (not its original sub-1 ratio) so it consumes every remaining pixel. Only
 * when both children are fully collapsed is an explicit blank tail row added.
 * Horizontal splits always keep both column shares and fill the height.
 */
export function splitGridTracks(
  node: SplitNode,
  collapsed: ReadonlySet<string>,
): SplitGridTracks {
  if (node.direction === 'row') {
    return {
      columns: `minmax(0, ${node.ratio}fr) ${SPLIT_HANDLE_SIZE}px minmax(0, ${1 - node.ratio}fr)`,
      rows: 'minmax(0,1fr)',
    }
  }
  const firstCollapsed = fullyCollapsedHeight(node.first, collapsed)
  const secondCollapsed = fullyCollapsedHeight(node.second, collapsed)
  const firstTrack =
    firstCollapsed !== null
      ? `${firstCollapsed}px`
      : secondCollapsed !== null
        ? 'minmax(0,1fr)'
        : `minmax(0, ${node.ratio}fr)`
  const secondTrack =
    secondCollapsed !== null
      ? `${secondCollapsed}px`
      : firstCollapsed !== null
        ? 'minmax(0,1fr)'
        : `minmax(0, ${1 - node.ratio}fr)`
  return {
    columns: 'minmax(0,1fr)',
    rows: `${firstTrack} ${SPLIT_HANDLE_SIZE}px ${secondTrack}${
      firstCollapsed !== null && secondCollapsed !== null ? ' minmax(0,1fr)' : ''
    }`,
  }
}

/**
 * Place a newly created / moved window into the unused height below a
 * collapsed title bar stack. A target may be a collapsed leaf (a standalone
 * column) or a whole split whose leaves are all collapsed. The old column
 * stays above as a fixed title-bar stack and the new expanded pane fills the
 * remaining height because it is the only flexible child.
 */
export function insertPaneInBlankTail(
  node: LayoutNode,
  target: BlankTailTarget,
  incomingPaneId: string,
  newSplitId: string,
  collapsed: ReadonlySet<string>,
): LayoutNode | null {
  if (target.kind === 'pane') {
    if (node.type === 'pane') {
      if (node.paneId !== target.id || !collapsed.has(node.paneId)) return null
      return {
        type: 'split',
        id: newSplitId,
        direction: 'column',
        ratio: 0.5,
        first: { ...node },
        second: { type: 'pane', paneId: incomingPaneId },
      }
    }
    const first = insertPaneInBlankTail(node.first, target, incomingPaneId, newSplitId, collapsed)
    if (first) return { ...node, first }
    const second = insertPaneInBlankTail(node.second, target, incomingPaneId, newSplitId, collapsed)
    return second ? { ...node, second } : null
  }

  if (node.type !== 'split') return null
  if (node.id === target.id) {
    if (fullyCollapsedHeight(node, collapsed) === null) return null
    return {
      type: 'split',
      id: newSplitId,
      direction: 'column',
      ratio: 0.5,
      first: node,
      second: { type: 'pane', paneId: incomingPaneId },
    }
  }
  const first = insertPaneInBlankTail(node.first, target, incomingPaneId, newSplitId, collapsed)
  if (first) return { ...node, first }
  const second = insertPaneInBlankTail(node.second, target, incomingPaneId, newSplitId, collapsed)
  return second ? { ...node, second } : null
}

export interface BlankTailCandidate {
  target: BlankTailTarget
  /** Visible unused rectangle below the collapsed title-bar stack. */
  rect: LayoutRect
  area: number
}

interface PixelRect extends LayoutRect {
  right: number
  bottom: number
}

function pixelRect(x: number, y: number, width: number, height: number): PixelRect {
  return {
    x,
    y,
    width: Math.max(0, width),
    height: Math.max(0, height),
    right: x + Math.max(0, width),
    bottom: y + Math.max(0, height),
  }
}

/**
 * Find every visible blank tail left by collapsed windows, measured with the
 * same grid rules as PageSurface. A row keeps each column's width while its
 * children may expose individual tails; a fully collapsed column stack
 * exposes one tail below the entire stack. Areas use actual canvas pixels so
 * the largest-gap choice matches what the user sees.
 */
export function collectBlankTailCandidates(
  node: LayoutNode,
  collapsed: ReadonlySet<string>,
  viewport: LayoutViewportSize = DEFAULT_LAYOUT_VIEWPORT,
): BlankTailCandidate[] {
  const candidates: BlankTailCandidate[] = []
  const root = pixelRect(0, 0, Math.max(1, viewport.width), Math.max(1, viewport.height))

  const addTail = (target: BlankTailTarget, parent: PixelRect, fixedHeight: number) => {
    const height = Math.max(0, parent.height - fixedHeight)
    if (height <= 0.01 || parent.width <= 0.01) return
    const rect = pixelRect(parent.x, parent.y + fixedHeight, parent.width, height)
    candidates.push({ target, rect, area: rect.width * rect.height })
  }

  const visit = (current: LayoutNode, rect: PixelRect, allowTail: boolean): void => {
    const fixed = fullyCollapsedHeight(current, collapsed)
    if (current.type === 'pane') {
      if (fixed !== null && allowTail) addTail({ kind: 'pane', id: current.paneId }, rect, fixed)
      return
    }
    if (fixed !== null && current.direction === 'column') {
      // Column splits host the single blank tail for a fully collapsed stack.
      if (allowTail) {
        addTail({ kind: 'split', id: current.id }, rect, fixed)
        return
      }
    }
    const contentHeight = Math.max(0, rect.height - SPLIT_HANDLE_SIZE)
    if (current.direction === 'row') {
      const contentWidth = Math.max(0, rect.width - SPLIT_HANDLE_SIZE)
      const firstWidth = contentWidth * current.ratio
      const first = pixelRect(rect.x, rect.y, firstWidth, rect.height)
      const second = pixelRect(
        rect.x + firstWidth + SPLIT_HANDLE_SIZE,
        rect.y,
        contentWidth - firstWidth,
        rect.height,
      )
      // Every column remembers its full height, even when its own stack is
      // collapsed, so tails remain as tall as the unused column space.
      visit(current.first, first, true)
      visit(current.second, second, true)
      return
    }

    const firstFixed = fullyCollapsedHeight(current.first, collapsed)
    const secondFixed = fullyCollapsedHeight(current.second, collapsed)
    if (firstFixed !== null && secondFixed !== null) {
      // The parent itself was handled above as a fully collapsed column.
      // Still recurse when allowTail was false so zero-height inner tails are
      // never reported as usable gaps.
      visit(current.first, pixelRect(rect.x, rect.y, rect.width, firstFixed), false)
      visit(
        current.second,
        pixelRect(rect.x, rect.y + firstFixed + SPLIT_HANDLE_SIZE, rect.width, secondFixed),
        false,
      )
      return
    }
    let firstHeight: number
    let secondHeight: number
    let secondY: number
    if (firstFixed !== null) {
      firstHeight = firstFixed
      secondHeight = Math.max(0, contentHeight - firstFixed)
      secondY = rect.y + firstFixed + SPLIT_HANDLE_SIZE
    } else if (secondFixed !== null) {
      secondHeight = secondFixed
      firstHeight = Math.max(0, contentHeight - secondFixed)
      secondY = rect.y + firstHeight + SPLIT_HANDLE_SIZE
    } else {
      firstHeight = contentHeight * current.ratio
      secondHeight = contentHeight - firstHeight
      secondY = rect.y + firstHeight + SPLIT_HANDLE_SIZE
    }
    visit(current.first, pixelRect(rect.x, rect.y, rect.width, firstHeight), false)
    visit(current.second, pixelRect(rect.x, secondY, rect.width, secondHeight), false)
  }

  visit(node, root, true)
  return candidates.sort((left, right) =>
    Math.abs(right.area - left.area) > 0.01
      ? right.area - left.area
      : Math.abs(left.rect.y - right.rect.y) > 0.01
        ? left.rect.y - right.rect.y
        : left.rect.x - right.rect.x
        || left.target.id.localeCompare(right.target.id),
  )
}

/**
 * Preferred adaptive destination before geometric slot scoring. Callers must
 * keep trying candidates if an insertion cannot be represented; this helper
 * only ranks the visible gaps.
 */
export function chooseBlankTail(
  node: LayoutNode,
  collapsed: ReadonlySet<string>,
  viewport: LayoutViewportSize = DEFAULT_LAYOUT_VIEWPORT,
): BlankTailCandidate | null {
  return collectBlankTailCandidates(node, collapsed, viewport)[0] ?? null
}

export function containsPane(node: LayoutNode, paneId: string): boolean {
  if (node.type === 'pane') return node.paneId === paneId
  return containsPane(node.first, paneId) || containsPane(node.second, paneId)
}

export function firstPaneId(node: LayoutNode): string {
  return node.type === 'pane' ? node.paneId : firstPaneId(node.first)
}

/**
 * Replace the target pane leaf with a split between the old pane and a new
 * pane. Returns null when the target is not in this tree.
 */
export function splitPaneNode(
  node: LayoutNode,
  targetPaneId: string,
  direction: SplitDirection,
  newPaneId: string,
  newSplitId: string,
  ratio = 0.5,
): LayoutNode | null {
  if (node.type === 'pane') {
    if (node.paneId !== targetPaneId) return null
    const newLeaf: LayoutNode = { type: 'pane', paneId: newPaneId }
    const oldLeaf: LayoutNode = { ...node }
    return {
      type: 'split',
      id: newSplitId,
      direction,
      ratio: clampRatio(ratio),
      first: oldLeaf,
      second: newLeaf,
    }
  }

  const first = splitPaneNode(node.first, targetPaneId, direction, newPaneId, newSplitId, ratio)
  if (first) return { ...node, first }
  const second = splitPaneNode(node.second, targetPaneId, direction, newPaneId, newSplitId, ratio)
  if (second) return { ...node, second }
  return null
}

/** Remove a leaf. The surviving sibling takes its place. Null means the tree is empty. */
export function removePaneNode(node: LayoutNode, paneId: string): LayoutNode | null {
  if (node.type === 'pane') return node.paneId === paneId ? null : node
  const first = removePaneNode(node.first, paneId)
  const second = removePaneNode(node.second, paneId)
  if (first === null) return second
  if (second === null) return first
  return { ...node, first, second }
}

export function updateSplitRatio(node: LayoutNode, splitId: string, ratio: number): LayoutNode {
  if (node.type === 'pane') return node
  if (node.id === splitId) return { ...node, ratio: clampRatio(ratio) }
  const first = updateSplitRatio(node.first, splitId, ratio)
  const second = updateSplitRatio(node.second, splitId, ratio)
  if (first === node.first && second === node.second) return node
  return {
    ...node,
    first,
    second,
  }
}

export function updateSplitRatioInTree(
  root: LayoutNode,
  splitId: string,
  ratio: number,
): LayoutNode {
  return updateSplitRatio(root, splitId, ratio)
}

export function splitById(node: LayoutNode, splitId: string): SplitNode | undefined {
  if (node.type === 'pane') return undefined
  if (node.id === splitId) return node
  return splitById(node.first, splitId) ?? splitById(node.second, splitId)
}

/**
 * Dock a pane at one edge of an existing leaf. The target keeps its identity
 * and its old subtree (or leaf) is compacted into one half; the incoming pane
 * fills the other half. `fill` is only meaningful for an empty workspace and
 * is handled by the reducer, not by this leaf splitter.
 */
export function dockPaneNode(
  node: LayoutNode,
  targetPaneId: string,
  zone: Exclude<SnapZone, 'fill'>,
  incomingPaneId: string,
  newSplitId: string,
): LayoutNode | null {
  if (node.type === 'pane') {
    if (node.paneId !== targetPaneId) return null
    const oldLeaf = { ...node }
    const incoming: LayoutNode = { type: 'pane', paneId: incomingPaneId }
    const horizontal = zone === 'left' || zone === 'right'
    return {
      type: 'split',
      id: newSplitId,
      direction: horizontal ? 'row' : 'column',
      ratio: 0.5,
      first: zone === 'left' || zone === 'top' ? incoming : oldLeaf,
      second: zone === 'right' || zone === 'bottom' ? incoming : oldLeaf,
    }
  }
  const first = dockPaneNode(node.first, targetPaneId, zone, incomingPaneId, newSplitId)
  if (first) return { ...node, first }
  const second = dockPaneNode(node.second, targetPaneId, zone, incomingPaneId, newSplitId)
  if (second) return { ...node, second }
  return null
}

export interface LayoutRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PaneRect {
  paneId: string
  rect: LayoutRect
}

/** Normalized geometry of every leaf, used by placement and covered by tests. */
export function collectPaneRects(
  node: LayoutNode | null,
  rect: LayoutRect = { x: 0, y: 0, width: 1, height: 1 },
): PaneRect[] {
  if (!node) return []
  if (node.type === 'pane') return [{ paneId: node.paneId, rect }]
  const first: LayoutRect =
    node.direction === 'row'
      ? { ...rect, width: rect.width * node.ratio }
      : { ...rect, height: rect.height * node.ratio }
  const second: LayoutRect =
    node.direction === 'row'
      ? {
          x: rect.x + first.width,
          y: rect.y,
          width: rect.width - first.width,
          height: rect.height,
        }
      : {
          x: rect.x,
          y: rect.y + first.height,
          width: rect.width,
          height: rect.height - first.height,
        }
  return [...collectPaneRects(node.first, first), ...collectPaneRects(node.second, second)]
}

/** The leaf with the most normalized area, used only as the no-focus target. */
export function largestPaneId(node: LayoutNode | null): string | null {
  let best: PaneRect | null = null
  for (const candidate of collectPaneRects(node)) {
    const area = candidate.rect.width * candidate.rect.height
    const bestArea = best ? best.rect.width * best.rect.height : -1
    if (!best || area > bestArea + 1e-12) best = candidate
  }
  return best?.paneId ?? null
}

export type InsertionZone = Exclude<SnapZone, 'fill'>

export interface InsertionChoice {
  targetPaneId: string
  zone: InsertionZone
  /** Deterministic quality score. Higher is better. */
  score: number
}

/**
 * Pick a place for a new Session / native page / local window without making
 * another workspace.
 *
 * Every leaf and all four edges are candidates. A candidate's new rectangle is
 * half of the target rectangle. The score is:
 *
 *   area × shape × widthFit² × heightFit²
 *
 * - area: the share of the workspace the new window gets (bigger targets win).
 * - shape: closeness to a comfortable landscape-ish 1.1:1 window, so a wide
 *   split prefers left/right and a tall split prefers top/bottom.
 * - fit: severe penalties below 19% width / 27% height, which keeps narrow
 *   file trees and already-squashed windows out of the way when possible.
 *
 * Candidates are visited in leaf order, then right/bottom/left/top; equal
 * scores therefore keep the conventional trailing edge first. If every
 * candidate is cramped the best of them is still returned: the caller must
 * never silently create a workspace just because the current one is busy.
 */
export function chooseInsertionSlot(node: LayoutNode): InsertionChoice | null {
  const leaves = collectPaneRects(node)
  const zones: InsertionZone[] = ['right', 'bottom', 'left', 'top']
  const minWidth = 0.19
  const minHeight = 0.27
  const idealAspect = 1.1
  let best: InsertionChoice | null = null
  for (const { paneId, rect } of leaves) {
    for (const zone of zones) {
      const horizontal = zone === 'left' || zone === 'right'
      const width = horizontal ? rect.width / 2 : rect.width
      const height = horizontal ? rect.height : rect.height / 2
      const area = width * height
      const aspect = width / Math.max(0.0001, height)
      const shape = Math.exp(-Math.abs(Math.log(aspect / idealAspect)))
      const widthFit = Math.min(1, width / minWidth)
      const heightFit = Math.min(1, height / minHeight)
      const score = area * shape * widthFit ** 2 * heightFit ** 2
      if (!best || score > best.score + 1e-12) {
        best = { targetPaneId: paneId, zone, score }
      }
    }
  }
  return best
}

export interface ViewportRect {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Four-way hit testing for a pointer inside a window. The window is split by
 * its center into four triangular zones: a dominant horizontal offset picks
 * left/right; otherwise the vertical offset picks top/bottom. The result is
 * based on the actual pointer position, not on which half a biased rectangle
 * happens to contain.
 */
export function snapZoneAtPoint(
  clientX: number,
  clientY: number,
  rect: ViewportRect,
): InsertionZone {
  const dx = clientX - (rect.left + rect.width / 2)
  const dy = clientY - (rect.top + rect.height / 2)
  const normalizedX = Math.abs(dx) / Math.max(1, rect.width / 2)
  const normalizedY = Math.abs(dy) / Math.max(1, rect.height / 2)
  if (normalizedX >= normalizedY) return dx >= 0 ? 'right' : 'left'
  return dy >= 0 ? 'bottom' : 'top'
}

/** The region of the target window that the preview / drop will occupy. */
export function snapPreviewRect(rect: ViewportRect, zone: InsertionZone): ViewportRect {
  const halfWidth = rect.width / 2
  const halfHeight = rect.height / 2
  switch (zone) {
    case 'left':
      return { left: rect.left, top: rect.top, width: halfWidth, height: rect.height }
    case 'right':
      return { left: rect.left + halfWidth, top: rect.top, width: halfWidth, height: rect.height }
    case 'top':
      return { left: rect.left, top: rect.top, width: rect.width, height: halfHeight }
    case 'bottom':
      return { left: rect.left, top: rect.top + halfHeight, width: rect.width, height: halfHeight }
  }
}
