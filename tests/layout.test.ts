import { describe, expect, it } from 'vitest'
import {
  COLLAPSED_PANE_HEIGHT,
  SPLIT_HANDLE_SIZE,
  chooseInsertionSlot,
  dockPaneNode,
  fullyCollapsedHeight,
  largestPaneId,
  snapPreviewRect,
  snapZoneAtPoint,
  type ViewportRect,
} from '../src/client/ui/state/layout'
import type { LayoutNode, SnapZone } from '../src/shared/types'

const rectangle: ViewportRect = { left: 100, top: 50, width: 400, height: 200 }

describe('pointer-driven snap geometry', () => {
  it.each([
    ['right', 320, 150],
    ['left', 280, 150],
    ['top', 300, 130],
    ['bottom', 300, 170],
  ] as const)('maps a pointer inside a window to the %s zone', (zone, x, y) => {
    expect(snapZoneAtPoint(x, y, rectangle)).toBe(zone)
  })

  it('uses the relative center offsets for diagonal pointer positions', () => {
    expect(snapZoneAtPoint(475, 225, rectangle)).toBe('right')
    expect(snapZoneAtPoint(380, 240, rectangle)).toBe('bottom')
    expect(snapZoneAtPoint(125, 75, rectangle)).toBe('left')
  })

  it.each([
    ['left', { left: 100, top: 50, width: 200, height: 200 }],
    ['right', { left: 300, top: 50, width: 200, height: 200 }],
    ['top', { left: 100, top: 50, width: 400, height: 100 }],
    ['bottom', { left: 100, top: 150, width: 400, height: 100 }],
  ] as const)('previews exactly the %s half of the target window', (zone, expected) => {
    expect(snapPreviewRect(rectangle, zone)).toEqual(expected)
  })
})

describe('layout-native docking', () => {
  const target: LayoutNode = { type: 'pane', paneId: 'target' }

  it.each([
    ['right', 'row', 'target', 'incoming'],
    ['left', 'row', 'incoming', 'target'],
    ['bottom', 'column', 'target', 'incoming'],
    ['top', 'column', 'incoming', 'target'],
  ] as const)(
    'docks an incoming window on the %s with the target kept in the other half',
    (zone: Exclude<SnapZone, 'fill'>, direction, firstPane, secondPane) => {
      const docked = dockPaneNode(target, 'target', zone, 'incoming', 'split-new')
      expect(docked).toMatchObject({
        type: 'split',
        id: 'split-new',
        direction,
        ratio: 0.5,
      })
      if (!docked || docked.type !== 'split') throw new Error('expected split')
      expect(docked.first).toEqual({ type: 'pane', paneId: firstPane })
      expect(docked.second).toEqual({ type: 'pane', paneId: secondPane })
    },
  )

  it('returns null when the target leaf is not in the tree', () => {
    expect(dockPaneNode(target, 'missing', 'right', 'incoming', 'split-new')).toBeNull()
  })
})

describe('rolled-up pane geometry', () => {
  const leaf = (paneId: string): LayoutNode => ({ type: 'pane', paneId })
  const column: LayoutNode = {
    type: 'split',
    id: 'column',
    direction: 'column',
    ratio: 0.5,
    first: leaf('top'),
    second: leaf('bottom'),
  }
  const rowWithCollapsedColumn: LayoutNode = {
    type: 'split',
    id: 'row',
    direction: 'row',
    ratio: 0.4,
    first: {
      type: 'split',
      id: 'left-column',
      direction: 'column',
      ratio: 0.5,
      first: leaf('first'),
      second: leaf('second'),
    },
    second: leaf('right'),
  }

  it('returns null while any window below the subtree is still open', () => {
    expect(fullyCollapsedHeight(null, new Set())).toBeNull()
    expect(fullyCollapsedHeight(leaf('top'), new Set())).toBeNull()
    expect(fullyCollapsedHeight(column, new Set(['top']))).toBeNull()
    expect(fullyCollapsedHeight(rowWithCollapsedColumn, new Set(['first', 'second']))).toBeNull()
  })

  it('reserves only a title bar per collapsed window, plus handles in a column', () => {
    expect(fullyCollapsedHeight(leaf('top'), new Set(['top']))).toBe(COLLAPSED_PANE_HEIGHT)
    expect(fullyCollapsedHeight(column, new Set(['top', 'bottom']))).toBe(
      COLLAPSED_PANE_HEIGHT * 2 + SPLIT_HANDLE_SIZE,
    )
  })

  it('uses the tallest side of a row and nests column height inside it', () => {
    expect(fullyCollapsedHeight(column, new Set(['top', 'bottom']))).toBeGreaterThan(
      COLLAPSED_PANE_HEIGHT,
    )
    expect(fullyCollapsedHeight(rowWithCollapsedColumn, new Set(['first', 'second']))).toBeNull()
    expect(
      fullyCollapsedHeight(rowWithCollapsedColumn, new Set(['first', 'second', 'right'])),
    ).toBe(COLLAPSED_PANE_HEIGHT * 2 + SPLIT_HANDLE_SIZE)
  })
})

describe('automatic Session placement', () => {
  it('splits a single full-size window on the bottom, giving both near-square regions', () => {
    expect(chooseInsertionSlot({ type: 'pane', paneId: 'only' })).toMatchObject({
      targetPaneId: 'only',
      zone: 'bottom',
    })
  })

  it('leaves a narrow file-tree leaf alone and picks the large editor as the best region', () => {
    const tree: LayoutNode = {
      type: 'split',
      id: 'root',
      direction: 'row',
      ratio: 0.19,
      first: { type: 'pane', paneId: 'files' },
      second: {
        type: 'split',
        id: 'right',
        direction: 'row',
        ratio: 0.58,
        first: { type: 'pane', paneId: 'editor' },
        second: { type: 'pane', paneId: 'terminal' },
      },
    }
    const choice = chooseInsertionSlot(tree)
    expect(choice).toMatchObject({ targetPaneId: 'editor', zone: 'bottom' })
    expect(choice?.score).toBeGreaterThan(0)
  })

  it('chooses a left/right split for a wide-and-short leaf', () => {
    const wide: LayoutNode = {
      type: 'split',
      id: 'stack',
      direction: 'column',
      ratio: 0.4,
      first: { type: 'pane', paneId: 'wide-top' },
      second: { type: 'pane', paneId: 'wide-bottom' },
    }
    expect(chooseInsertionSlot(wide)).toMatchObject({ targetPaneId: 'wide-bottom', zone: 'right' })
  })

  it('contains no fixed pixel assumptions: returning a choice is guaranteed for any nonempty leaf tree', () => {
    const tiny: LayoutNode = { type: 'pane', paneId: 'tiny' }
    expect(chooseInsertionSlot(tiny)).not.toBeNull()
  })

  it('selects the largest leaf as the no-focus placement target', () => {
    const tree: LayoutNode = {
      type: 'split',
      id: 'root',
      direction: 'row',
      ratio: 0.3,
      first: { type: 'pane', paneId: 'small' },
      second: {
        type: 'split',
        id: 'right',
        direction: 'column',
        ratio: 0.6,
        first: { type: 'pane', paneId: 'largest' },
        second: { type: 'pane', paneId: 'other' },
      },
    }
    expect(largestPaneId(tree)).toBe('largest')
    expect(largestPaneId(null)).toBeNull()
  })
})
