import { describe, expect, it } from 'vitest'
import type { LayoutNode } from '../src/shared/types'
import { collectPaneIds } from '../src/client/ui/state/layout'
import {
  collectFocusPaneRects,
  directionalFocusPane,
  pickDirectionalFocus,
} from '../src/client/ui/state/focusNavigation'
import { createInitialState } from '../src/client/ui/state/workbench'

const viewport = { width: 1200, height: 900 }

describe('directional focus within one workspace', () => {
  it('gives every pane normal-layout geometry and maps collapsed panes to their title bar', () => {
    const tree: LayoutNode = {
      type: 'split',
      id: 'root',
      direction: 'row',
      ratio: 0.5,
      first: {
        type: 'split',
        id: 'left-stack',
        direction: 'column',
        ratio: 0.5,
        first: { type: 'pane', paneId: 'top-left' },
        second: { type: 'pane', paneId: 'bottom-left' },
      },
      second: { type: 'pane', paneId: 'right' },
    }
    const normal = collectFocusPaneRects(tree, new Set(), viewport)
    expect(normal.map((entry) => entry.paneId)).toEqual(['top-left', 'bottom-left', 'right'])
    const collapsed = collectFocusPaneRects(tree, new Set(['top-left']), viewport)
    expect(collapsed.find((entry) => entry.paneId === 'top-left')?.height).toBe(36)
    expect(collapsed.find((entry) => entry.paneId === 'top-left')?.top).toBe(0)
    expect(collapsed.find((entry) => entry.paneId === 'bottom-left')?.top).toBe(36 + 9)
  })

  it('moves left and right across a single row and does not wrap at the ends', () => {
    const tree: LayoutNode = {
      type: 'split',
      id: 'row',
      direction: 'row',
      ratio: 0.4,
      first: { type: 'pane', paneId: 'left' },
      second: {
        type: 'split',
        id: 'right-stack',
        direction: 'column',
        ratio: 0.5,
        first: { type: 'pane', paneId: 'top-right' },
        second: { type: 'pane', paneId: 'bottom-right' },
      },
    }
    expect(directionalFocusPane(tree, new Set(), 'left', 'right', viewport)).toBe('top-right')
    expect(directionalFocusPane(tree, new Set(), 'top-right', 'left', viewport)).toBe('left')
    expect(directionalFocusPane(tree, new Set(), 'bottom-right', 'left', viewport)).toBe('left')
    expect(directionalFocusPane(tree, new Set(), 'left', 'left', viewport)).toBeNull()
    expect(directionalFocusPane(tree, new Set(), 'top-right', 'right', viewport)).toBeNull()
    expect(directionalFocusPane(tree, new Set(), 'top-right', 'down', viewport)).toBe('bottom-right')
    expect(directionalFocusPane(tree, new Set(), 'bottom-right', 'up', viewport)).toBe('top-right')
  })

  it('uses visible collapsed title-bar geometry instead of hidden original heights', () => {
    const tree: LayoutNode = {
      type: 'split',
      id: 'stack',
      direction: 'column',
      ratio: 0.5,
      first: { type: 'pane', paneId: 'top' },
      second: { type: 'pane', paneId: 'bottom' },
    }
    const rects = collectFocusPaneRects(tree, new Set(['top']), viewport)
    expect(rects[0].height).toBe(36)
    expect(rects[1].top).toBe(36 + 9)
    expect(pickDirectionalFocus(rects, 'bottom', 'up')).toBe('top')
    expect(pickDirectionalFocus(rects, 'top', 'down')).toBe('bottom')
  })

  it('prefers an aligned neighbour over a closer centre in an adjacent misaligned column', () => {
    const rects = [
      { paneId: 'origin', left: 0, top: 200, width: 100, height: 100 },
      { paneId: 'aligned', left: 120, top: 200, width: 100, height: 100 },
      { paneId: 'diagonal', left: 120, top: 0, width: 100, height: 100 },
    ]
    expect(pickDirectionalFocus(rects, 'origin', 'right')).toBe('aligned')
  })

  it('starts from a canvas edge when there is no current focus', () => {
    const rects = [
      { paneId: 'left', left: 0, top: 100, width: 100, height: 400 },
      { paneId: 'top-right', left: 120, top: 100, width: 100, height: 180 },
      { paneId: 'bottom-right', left: 120, top: 300, width: 100, height: 200 },
    ]
    expect(pickDirectionalFocus(rects, null, 'right')).toBe('top-right')
    expect(pickDirectionalFocus(rects, null, 'left')).toBe('left')
    expect(pickDirectionalFocus(rects, null, 'up')).toBe('left')
  })

  it('works on the initial workbench layout and includes collapsed windows as visible focus targets', () => {
    const state = createInitialState('/tmp/focus-home')
    const page = state.pages[0]
    if (!page.layout) throw new Error('expected initial layout')
    const [files, editor, terminal] = collectPaneIds(page.layout)
    expect(directionalFocusPane(page.layout, new Set(), files, 'right', viewport)).toBe(editor)
    expect(directionalFocusPane(page.layout, new Set(), editor, 'left', viewport)).toBe(files)
    expect(directionalFocusPane(page.layout, new Set(), terminal, 'left', viewport)).toBe(editor)
    expect(directionalFocusPane(page.layout, new Set([terminal]), editor, 'right', viewport)).toBe(terminal)
  })
})
