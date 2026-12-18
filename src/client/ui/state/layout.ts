import type { LayoutNode, SplitDirection, SplitNode } from '../../../shared/types'

export const MIN_RATIO = 0.08
export const MAX_RATIO = 0.92

export function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio))
}

export function collectPaneIds(node: LayoutNode | null | undefined): string[] {
  if (!node) return []
  if (node.type === 'pane') return [node.paneId]
  return [...collectPaneIds(node.first), ...collectPaneIds(node.second)]
}

export function collectSplitIds(node: LayoutNode | null | undefined): string[] {
  if (!node) return []
  if (node.type === 'pane') return []
  return [node.id, ...collectSplitIds(node.first), ...collectSplitIds(node.second)]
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
