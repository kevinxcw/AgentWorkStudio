import { describe, expect, it } from 'vitest'
import { probeDropTarget } from '../src/client/ui/dropTarget'
import { collectPaneIds, type ViewportRect } from '../src/client/ui/state/layout'
import { createInitialState, workbenchReducer } from '../src/client/ui/state/workbench'
import type { WorkbenchState } from '../src/shared/types'

class FakeElement {
  parent: FakeElement | null = null
  readonly dataset: Record<string, string>
  readonly rect: ViewportRect

  constructor(dataset: Record<string, string> = {}, rect: ViewportRect = zeroRect()) {
    this.dataset = dataset
    this.rect = rect
  }

  append(child: FakeElement): FakeElement {
    child.parent = this
    return child
  }

  contains(candidate: FakeElement): boolean {
    for (let node: FakeElement | null = candidate; node; node = node.parent) {
      if (node === this) return true
    }
    return false
  }

  closest(selector: string): FakeElement | null {
    const attribute = selector.slice(1, -1).replace(/^data-/, '').replace(/-([a-z])/g, (_, letter: string) =>
      letter.toUpperCase(),
    )
    for (let node: FakeElement | null = this; node; node = node.parent) {
      if (node.dataset[attribute] !== undefined) return node
    }
    return null
  }

  getBoundingClientRect(): ViewportRect {
    return this.rect
  }
}

function zeroRect(): ViewportRect {
  return { left: 0, top: 0, width: 0, height: 0 }
}

function asElement(node: FakeElement): Element {
  return node as unknown as Element
}

function homeState(): {
  state: WorkbenchState
  pageId: string
  dragged: string
  target: string
} {
  const state = createInitialState('/tmp/workbench-drop-probe')
  const page = state.pages[0]
  const [dragged, target] = collectPaneIds(page.layout)
  return { state, pageId: page.id, dragged, target }
}

describe('workbench drag drop targets', () => {
  it('hits a live pane in the portal layer without a page ancestor', () => {
    const { state, pageId, dragged, target } = homeState()
    const host = new FakeElement({ paneHost: target })
    const pane = host.append(
      new FakeElement(
        { snapPaneId: target },
        { left: 100, top: 50, width: 400, height: 300 },
      ),
    )

    const result = probeDropTarget(state, 450, 150, dragged, () => asElement(pane))

    expect(pane.closest('[data-snap-workspace-id]')).toBeNull()
    expect(result).toEqual({
      pendingPageId: null,
      drop: {
        pageId,
        paneId: target,
        zone: 'right',
        preview: { left: 300, top: 50, width: 200, height: 300 },
      },
    })
  })

  it('feeds the resolved portal drop into the existing move reducer', () => {
    const { state, pageId, dragged, target } = homeState()
    const pane = new FakeElement(
      { snapPaneId: target },
      { left: 100, top: 50, width: 400, height: 300 },
    )
    const probe = probeDropTarget(state, 450, 150, dragged, () => asElement(pane))
    expect(probe.drop).not.toBeNull()

    const moved = workbenchReducer(state, {
      type: 'movePane',
      paneId: dragged,
      targetPageId: pageId,
      targetPaneId: probe.drop!.paneId,
      zone: probe.drop!.zone,
    })

    expect(moved).not.toBe(state)
    expect(moved.focusedPaneId).toBe(dragged)
    expect(moved.activePageId).toBe(pageId)
    expect(collectPaneIds(moved.pages[0].layout).length).toBe(
      collectPaneIds(state.pages[0].layout).length,
    )
  })

  it('does not target a pane over itself or a pane from an inactive workspace', () => {
    const { state, dragged } = homeState()
    const own = new FakeElement({ snapPaneId: dragged }, { left: 0, top: 0, width: 200, height: 200 })
    expect(probeDropTarget(state, 150, 100, dragged, () => asElement(own)).drop).toBeNull()

    const elsewhere = new FakeElement(
      { snapPaneId: 'remote-pane' },
      { left: 0, top: 0, width: 200, height: 200 },
    )
    const inactive: WorkbenchState = {
      ...state,
      pages: [
        ...state.pages,
        { id: 'other-page', workspaceNo: 2, name: '其它工作区', layout: { type: 'pane', paneId: 'remote-pane' } },
      ],
    }
    expect(probeDropTarget(inactive, 150, 100, dragged, () => asElement(elsewhere)).drop).toBeNull()
  })

  it('hits a collapsed pane blank tail inside its portal host, outside the page surface', () => {
    const { state, pageId, dragged, target } = homeState()
    const host = new FakeElement({ paneHost: target })
    const frame = host.append(new FakeElement({ paneFrame: target }))
    const tail = frame.append(
      new FakeElement(
        { blankTailId: target, blankTailKind: 'pane' },
        { left: 120, top: 420, width: 380, height: 180 },
      ),
    )

    const result = probeDropTarget(state, 180, 460, dragged, () => asElement(tail))

    expect(tail.closest('[data-snap-workspace-id]')).toBeNull()
    expect(tail.closest('[data-snap-pane-id]')).toBeNull()
    expect(result.drop).toEqual({
      pageId,
      paneId: null,
      zone: 'fill',
      blankTail: { kind: 'pane', id: target },
      preview: { left: 120, top: 420, width: 380, height: 180 },
    })
  })

  it('still hits a split blank tail inside the page surface and rejects short tails', () => {
    const { state, pageId, dragged } = homeState()
    const surface = new FakeElement({ snapWorkspaceId: pageId }, { left: 0, top: 0, width: 800, height: 600 })
    const split = surface.append(new FakeElement({ splitId: 'split-tail' }))
    const tail = split.append(
      new FakeElement(
        { blankTailId: 'split-tail', blankTailKind: 'split' },
        { left: 20, top: 320, width: 760, height: 240 },
      ),
    )

    expect(probeDropTarget(state, 200, 400, dragged, () => asElement(tail)).drop).toEqual({
      pageId,
      paneId: null,
      zone: 'fill',
      blankTail: { kind: 'split', id: 'split-tail' },
      preview: { left: 20, top: 320, width: 760, height: 240 },
    })

    tail.rect.height = 4
    expect(probeDropTarget(state, 200, 300, dragged, () => asElement(tail)).drop).toBeNull()
  })

  it('keeps workspace hover-switch tabs and empty-workspace fill drops', () => {
    const { state, dragged } = homeState()
    const tab = new FakeElement({ workspaceTabId: 'next-workspace' }, { left: 0, top: 0, width: 100, height: 30 })
    expect(probeDropTarget(state, 40, 12, dragged, () => asElement(tab))).toEqual({
      drop: null,
      pendingPageId: 'next-workspace',
    })

    const empty: WorkbenchState = {
      ...state,
      activePageId: 'empty-workspace',
      pages: [...state.pages, { id: 'empty-workspace', workspaceNo: 2, name: '空白工作区', layout: null }],
    }
    const surface = new FakeElement(
      { snapWorkspaceId: 'empty-workspace' },
      { left: 100, top: 40, width: 500, height: 360 },
    )
    expect(probeDropTarget(empty, 200, 150, dragged, () => asElement(surface)).drop).toEqual({
      pageId: 'empty-workspace',
      paneId: null,
      zone: 'fill',
      preview: { left: 108, top: 48, width: 484, height: 344 },
    })
  })
})
