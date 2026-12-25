import { describe, expect, it } from 'vitest'
import type { BlankTailTarget, LayoutNode } from '../src/shared/types'
import {
  chooseBlankTail,
  collectBlankTailCandidates,
  collectPaneIds,
  collectPaneRects,
} from '../src/client/ui/state/layout'
import { createInitialState, workbenchReducer } from '../src/client/ui/state/workbench'

const HOME = '/tmp/adaptive-home'
const leaf = (paneId: string): LayoutNode => ({ type: 'pane', paneId })
const viewport = { width: 1000, height: 800 }

function rectOf(layout: LayoutNode | null, paneId: string) {
  const found = collectPaneRects(layout).find((entry) => entry.paneId === paneId)
  if (!found) throw new Error(`missing pane ${paneId}`)
  return found.rect
}

describe('visible blank tails from collapsed windows', () => {
  it('measures the actual unused rectangle below a collapsed title bar', () => {
    const tree: LayoutNode = {
      type: 'split',
      id: 'row',
      direction: 'row',
      ratio: 0.3,
      first: leaf('a'),
      second: leaf('b'),
    }
    const candidates = collectBlankTailCandidates(tree, new Set(['b']), viewport)
    expect(candidates).toHaveLength(1)
    const candidate = candidates[0]
    expect(candidate.target).toEqual<BlankTailTarget>({ kind: 'pane', id: 'b' })
    expect(candidate.rect.x).toBeCloseTo((1000 - 9) * 0.3 + 9)
    expect(candidate.rect.width).toBeCloseTo((1000 - 9) * 0.7)
    expect(candidate.rect.y).toBe(36)
    expect(candidate.rect.height).toBe(800 - 36)
  })

  it('uses one tail for a fully collapsed column stack instead of inventing per-row gaps', () => {
    const tree: LayoutNode = {
      type: 'split',
      id: 'stack',
      direction: 'column',
      ratio: 0.5,
      first: leaf('top'),
      second: leaf('bottom'),
    }
    const candidates = collectBlankTailCandidates(tree, new Set(['top', 'bottom']), viewport)
    expect(candidates).toHaveLength(1)
    expect(candidates[0].target).toEqual({ kind: 'split', id: 'stack' })
    expect(candidates[0].rect.y).toBe(36 + 9 + 36)
    expect(candidates[0].rect.height).toBe(800 - 81)
  })

  it('prefers the largest actual area, so a shorter viewport can change the winner', () => {
    const rightStack: LayoutNode = {
      type: 'split',
      id: 'right-stack',
      direction: 'column',
      ratio: 0.5,
      first: leaf('right-top'),
      second: leaf('right-bottom'),
    }
    const tree: LayoutNode = {
      type: 'split',
      id: 'root',
      direction: 'row',
      ratio: 0.4,
      first: leaf('left'),
      second: rightStack,
    }
    const collapsed = new Set(['left', 'right-top', 'right-bottom'])
    expect(chooseBlankTail(tree, collapsed, { width: 1000, height: 800 })?.target)
      .toEqual({ kind: 'split', id: 'right-stack' })
    expect(chooseBlankTail(tree, collapsed, { width: 1000, height: 100 })?.target)
      .toEqual({ kind: 'pane', id: 'left' })
  })

  it('breaks equal-area ties from top to bottom and then left to right', () => {
    const tree: LayoutNode = {
      type: 'split',
      id: 'row',
      direction: 'row',
      ratio: 0.5,
      first: leaf('left'),
      second: leaf('right'),
    }
    const candidates = collectBlankTailCandidates(tree, new Set(['left', 'right']), viewport)
    expect(candidates.map((candidate) => candidate.target.id)).toEqual(['left', 'right'])
    expect(candidates[0].area).toBeCloseTo(candidates[1].area)
  })

  it('ignores a collapsed pane whose column still has an expanded sibling, and returns null without gaps', () => {
    const stack: LayoutNode = {
      type: 'split',
      id: 'stack',
      direction: 'column',
      ratio: 0.5,
      first: leaf('top'),
      second: leaf('bottom'),
    }
    expect(chooseBlankTail(stack, new Set(['top']), viewport)).toBeNull()
    expect(chooseBlankTail(stack, new Set(), viewport)).toBeNull()
  })
})

describe('adaptive window creation across every automatic entry', () => {
  const initial = createInitialState(HOME)
  const initialPage = initial.pages[0]
  const [, editor, terminal] = collectPaneIds(initialPage.layout)
  const collapsedTerminal = workbenchReducer(initial, {
    type: 'toggleCollapsed',
    paneId: terminal,
  })

  it('fills the collapsed column before generic scoring and keeps the folded pane folded', () => {
    const before = rectOf(initialPage.layout, terminal)
    const state = workbenchReducer(collapsedTerminal, {
      type: 'createWindow',
      spec: { kind: 'files', fileRoot: '/tmp/data' },
      autoViewport: viewport,
    })
    const newPane = state.focusedPaneId!
    expect(state.pages[0].layout).not.toBe(initialPage.layout)
    expect(state.collapsedPaneIds).toContain(terminal)
    expect(state.panes[terminal]).toBeDefined()
    const created = rectOf(state.pages[0].layout, newPane)
    expect(created.x).toBeCloseTo(before.x)
    expect(created.width).toBeCloseTo(before.width)
    expect(created.y).toBeGreaterThan(before.y)
    // The new expanded pane consumes the tail, so no same gap remains.
    expect(collectBlankTailCandidates(state.pages[0].layout!, new Set(state.collapsedPaneIds), viewport))
      .toEqual([])
  })

  it.each([
    ['new window', () => ({
      type: 'createWindow' as const,
      spec: { kind: 'files' as const, fileRoot: '/tmp/data' },
      autoViewport: viewport,
    })],
    ['Session window', () => ({
      type: 'openSessionWindow' as const,
      sessionId: 'session-gap',
      autoViewport: viewport,
    })],
    ['native DSH page', () => ({
      type: 'openNativeWindow' as const,
      panelId: 'plugins',
      title: '插件',
      autoViewport: viewport,
    })],
    ['DSH terminal', () => ({
      type: 'openDshTerminalWindow' as const,
      sessionId: 'session-gap',
      terminalId: 'terminal-gap',
      autoViewport: viewport,
    })],
    ['local window shortcut', () => ({
      type: 'addLocalWindow' as const,
      kind: 'files' as const,
      autoViewport: viewport,
    })],
  ])('routes %s automatic placement into the largest gap', (_label, buildAction) => {
    const before = rectOf(initialPage.layout, terminal)
    const state = workbenchReducer(collapsedTerminal, buildAction())
    const newPane = state.focusedPaneId!
    expect(newPane).not.toBe(terminal)
    expect(state.collapsedPaneIds).toContain(terminal)
    const created = rectOf(state.pages[0].layout, newPane)
    expect(created.x).toBeCloseTo(before.x)
    expect(created.width).toBeCloseTo(before.width)
    expect(created.y).toBeGreaterThan(before.y)
  })

  it('keeps background automatic placement non-focusing while still filling the gap', () => {
    const state = workbenchReducer(collapsedTerminal, {
      type: 'createWindow',
      spec: { kind: 'session', sessionId: 'background-session' },
      activate: false,
      autoViewport: viewport,
    })
    expect(state.focusedPaneId).toBe(terminal)
    expect(state.activePageId).toBe(initial.activePageId)
    expect(Object.keys(state.panes)).toHaveLength(Object.keys(collapsedTerminal.panes).length + 1)
    expect(collectBlankTailCandidates(state.pages[0].layout!, new Set(state.collapsedPaneIds), viewport))
      .toEqual([])
  })

  it('leaves explicit directional placement and empty-workspace fill unchanged', () => {
    const explicit = workbenchReducer(collapsedTerminal, {
      type: 'createWindow',
      spec: { kind: 'editor', directory: '/tmp' },
      placement: { targetPaneId: editor, zone: 'right' },
      autoViewport: viewport,
    })
    const explicitPane = explicit.focusedPaneId!
    const editorBefore = rectOf(initialPage.layout, editor)
    const placed = rectOf(explicit.pages[0].layout, explicitPane)
    expect(placed.x).toBeCloseTo(editorBefore.x + editorBefore.width / 2)
    expect(placed.x).toBeLessThan(rectOf(initialPage.layout, terminal).x)

    const empty = workbenchReducer(initial, { type: 'addPage' })
    const filled = workbenchReducer(empty, {
      type: 'createWindow',
      spec: { kind: 'files', fileRoot: '/tmp/empty' },
      autoViewport: viewport,
    })
    expect(filled.pages.find((page) => page.id === filled.activePageId)?.layout)
      .toEqual({ type: 'pane', paneId: filled.focusedPaneId })
  })

  it('preserves explicit settings in an automatically placed window', () => {
    const state = workbenchReducer(collapsedTerminal, {
      type: 'createWindow',
      spec: { kind: 'files', fileRoot: '/tmp/data', showHidden: true },
      autoViewport: viewport,
    })
    const pane = state.panes[state.focusedPaneId!]
    expect(state.apps[pane.appId]).toMatchObject({
      kind: 'files',
      fileRoot: '/tmp/data',
      showHidden: true,
    })
  })
})
