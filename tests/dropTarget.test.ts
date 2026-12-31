import { describe, expect, it } from 'vitest'
import {
  captureDropGeometry,
  previewStateForDrop,
  probeDropTarget,
  sameDropTarget,
  type DropGeometry,
  type DropTarget,
} from '../src/client/ui/dropTarget'
import { collectPaneIds, type ViewportRect } from '../src/client/ui/state/layout'
import { createInitialState, workbenchReducer } from '../src/client/ui/state/workbench'
import type { LayoutNode, WorkbenchState } from '../src/shared/types'

class FakeElement {
  parent: FakeElement | null = null
  readonly children: FakeElement[] = []
  readonly dataset: Record<string, string>
  readonly className: string
  rect: ViewportRect

  constructor(
    attributes: { dataset?: Record<string, string>; className?: string } = {},
    rect: ViewportRect = zeroRect(),
  ) {
    this.dataset = attributes.dataset ?? {}
    this.className = attributes.className ?? ''
    this.rect = rect
  }

  append(child: FakeElement): FakeElement {
    child.parent = this
    this.children.push(child)
    return child
  }

  private matches(selector: string): boolean {
    if (selector.startsWith('.')) return this.className.split(/\s+/).includes(selector.slice(1))
    const attribute = /^\[data-([a-z-]+)\]$/.exec(selector)?.[1]
    if (!attribute) return false
    const key = attribute.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
    return this.dataset[key] !== undefined
  }

  private descendants(): FakeElement[] {
    const result: FakeElement[] = []
    for (const child of this.children) result.push(child, ...child.descendants())
    return result
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.descendants().filter((element) => element.matches(selector))
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }

  closest(selector: string): FakeElement | null {
    for (let node: FakeElement | null = this; node; node = node.parent) {
      if (node.matches(selector)) return node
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

function asRoot(node: FakeElement): HTMLElement {
  return node as unknown as HTMLElement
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

function geometry(overrides: Partial<DropGeometry> = {}): DropGeometry {
  return {
    activePageId: 'page-a',
    emptyPage: false,
    pageRect: { left: 0, top: 0, width: 900, height: 600 },
    panes: [],
    tails: [],
    tabs: [],
    ...overrides,
  }
}

function layoutShape(node: LayoutNode | null): string {
  if (!node) return ''
  if (node.type === 'pane') return `pane(${node.paneId})`
  return `${node.direction}(${layoutShape(node.first)},${layoutShape(node.second)})`
}

describe('workbench drag drop targets', () => {
  it('probes the four original window regions from frozen pane geometry', () => {
    const frozen = geometry({
      panes: [
        { paneId: 'dragged', rect: { left: 0, top: 0, width: 200, height: 300 } },
        { paneId: 'target', rect: { left: 100, top: 50, width: 400, height: 300 } },
      ],
    })

    expect(probeDropTarget(frozen, 450, 150, 'dragged')).toEqual({
      pendingPageId: null,
      drop: { pageId: 'page-a', paneId: 'target', zone: 'right' },
    })
    expect(probeDropTarget(frozen, 150, 90, 'dragged').drop?.zone).toBe('left')
    expect(probeDropTarget(frozen, 250, 70, 'dragged').drop?.zone).toBe('top')
    expect(probeDropTarget(frozen, 250, 320, 'dragged').drop?.zone).toBe('bottom')
    expect(probeDropTarget(frozen, 50, 200, 'dragged').drop).toBeNull()
  })

  it('feeds the resolved frozen drop into the existing move reducer', () => {
    const { state, pageId, dragged, target } = homeState()
    const frozen = geometry({
      activePageId: pageId,
      panes: [{ paneId: target, rect: { left: 100, top: 50, width: 400, height: 300 } }],
    })
    const probe = probeDropTarget(frozen, 450, 150, dragged)
    expect(probe.drop).not.toBeNull()

    const preview = previewStateForDrop(state, dragged, probe.drop)
    expect(preview).not.toBeNull()
    expect(preview!.focusedPaneId).toBe(dragged)
    expect(preview!.activePageId).toBe(pageId)
    expect(collectPaneIds(preview!.pages[0].layout).length).toBe(
      collectPaneIds(state.pages[0].layout).length,
    )
    expect(state.focusedPaneId).not.toBe(dragged)

    const committed = workbenchReducer(state, {
      type: 'movePane',
      paneId: dragged,
      targetPageId: pageId,
      targetPaneId: probe.drop!.paneId,
      zone: probe.drop!.zone,
    })
    // Preview and commit allocate distinct internal split ids; the visible
    // topology and pane placement must be identical.
    expect(layoutShape(committed.pages[0].layout)).toBe(layoutShape(preview!.pages[0].layout))
  })

  it('keeps original window bounds even after the preview relocates the target', () => {
    const { state, pageId, dragged, target } = homeState()
    const frozen = geometry({
      activePageId: pageId,
      panes: [{ paneId: target, rect: { left: 100, top: 50, width: 400, height: 300 } }],
    })
    const first = probeDropTarget(frozen, 450, 150, dragged)
    const preview = previewStateForDrop(state, dragged, first.drop)
    expect(preview).not.toBeNull()

    // The preview moved the real target pane, but hit testing must keep using
    // the snapshot captured before preview reflow.
    expect(probeDropTarget(frozen, 450, 150, dragged)).toEqual(first)
    expect(probeDropTarget(frozen, 150, 150, dragged).drop?.zone).toBe('left')
    expect(frozen.panes[0].rect).toEqual({ left: 100, top: 50, width: 400, height: 300 })
  })

  it('does not target the dragged pane and keeps workspace/fill probes intact', () => {
    const { state, dragged } = homeState()
    const frozen = geometry({
      panes: [{ paneId: dragged, rect: { left: 0, top: 0, width: 200, height: 200 } }],
      tabs: [{ pageId: 'next-workspace', rect: { left: 0, top: 0, width: 100, height: 30 } }],
    })
    expect(probeDropTarget(frozen, 150, 100, dragged).drop).toBeNull()
    expect(probeDropTarget(frozen, 40, 12, dragged)).toEqual({
      drop: null,
      pendingPageId: 'next-workspace',
    })
    const emptyFrozen = geometry({
      emptyPage: true,
      pageRect: { left: 100, top: 40, width: 500, height: 360 },
    })
    expect(probeDropTarget(emptyFrozen, 300, 200, dragged)).toEqual({
      pendingPageId: null,
      drop: { pageId: 'page-a', paneId: null, zone: 'fill' },
    })

    const empty: WorkbenchState = {
      ...state,
      activePageId: 'empty-workspace',
      pages: [...state.pages, { id: 'empty-workspace', workspaceNo: 2, name: '空白工作区', layout: null }],
    }
    const emptyDrop = probeDropTarget(
      geometry({
        activePageId: 'empty-workspace',
        emptyPage: true,
        pageRect: { left: 100, top: 40, width: 500, height: 360 },
      }),
      200,
      150,
      dragged,
    )
    expect(previewStateForDrop(empty, dragged, emptyDrop.drop)?.activePageId).toBe(
      'empty-workspace',
    )
  })

  it('hits visible blank tails before panes and skips short or inactive workspace tails', () => {
    const frozen = geometry({
      panes: [{ paneId: 'target', rect: { left: 0, top: 0, width: 400, height: 600 } }],
      tails: [
        { kind: 'pane', id: 'target', rect: { left: 20, top: 420, width: 380, height: 180 } },
        { kind: 'split', id: 'short', rect: { left: 0, top: 0, width: 400, height: 4 } },
      ],
    })
    expect(probeDropTarget(frozen, 180, 460, 'dragged').drop).toEqual({
      pageId: 'page-a',
      paneId: null,
      zone: 'fill',
      blankTail: { kind: 'pane', id: 'target' },
    })
    expect(probeDropTarget(frozen, 180, 300, 'dragged').drop?.paneId).toBe('target')
  })

  it('detects only target changes so unchanged pointer moves keep the same preview', () => {
    const right: DropTarget = { pageId: 'p', paneId: 'target', zone: 'right' }
    expect(sameDropTarget(right, { ...right })).toBe(true)
    expect(sameDropTarget(right, { ...right, zone: 'left' })).toBe(false)
    expect(sameDropTarget(null, null)).toBe(true)
    expect(sameDropTarget(null, right)).toBe(false)
    expect(sameDropTarget(
      { pageId: 'p', paneId: null, zone: 'fill', blankTail: { kind: 'pane', id: 'target' } },
      { pageId: 'p', paneId: null, zone: 'fill', blankTail: { kind: 'pane', id: 'other' } },
    )).toBe(false)
  })

  it('captures logical anchor rectangles, portal tails, tabs and the expanded layer', () => {
    const { state, pageId, dragged, target } = homeState()
    const root = new FakeElement({ className: 'aws-root' })
    const page = root.append(new FakeElement(
      { dataset: { pageId } },
      { left: 100, top: 40, width: 800, height: 600 },
    ))
    root.append(new FakeElement({ className: 'pane-layer' }, { left: 100, top: 40, width: 800, height: 600 }))
    root.append(new FakeElement({
      dataset: { workspaceTabId: pageId },
    }, { left: 10, top: 8, width: 80, height: 28 }))
    root.append(new FakeElement({
      dataset: { workspaceTabId: 'other-page' },
    }, { left: 96, top: 8, width: 80, height: 28 }))
    for (const [index, paneId] of collectPaneIds(state.pages[0].layout).entries()) {
      page.append(new FakeElement(
        { dataset: { paneAnchor: paneId } },
        { left: 100 + index * 200, top: 40, width: 200, height: 600 },
      ))
    }
    const frame = root.append(new FakeElement({ dataset: { paneFrame: dragged } }))
    frame.append(new FakeElement(
      { dataset: { blankTailKind: 'pane', blankTailId: dragged } },
      { left: 110, top: 320, width: 180, height: 100 },
    ))
    page.append(new FakeElement(
      { dataset: { blankTailKind: 'split', blankTailId: 'split-tail' } },
      { left: 120, top: 500, width: 760, height: 120 },
    ))
    // Inactive workspace and zero-height tails must not become targets.
    const otherPage = root.append(new FakeElement({ dataset: { pageId: 'other-page' } }))
    otherPage.append(new FakeElement(
      { dataset: { blankTailKind: 'split', blankTailId: 'inactive-tail' } },
      { left: 0, top: 0, width: 400, height: 100 },
    ))
    page.append(new FakeElement(
      { dataset: { blankTailKind: 'split', blankTailId: 'short-tail' } },
      { left: 0, top: 0, width: 400, height: 4 },
    ))

    const frozen = captureDropGeometry(asRoot(root), state)!
    expect(frozen.activePageId).toBe(pageId)
    expect(frozen.emptyPage).toBe(false)
    expect(frozen.tabs.map((tab) => tab.pageId)).toEqual([pageId, 'other-page'])
    expect(frozen.panes).toHaveLength(3)
    expect(frozen.panes.find((pane) => pane.paneId === target)?.rect).toEqual({
      left: 300,
      top: 40,
      width: 200,
      height: 600,
    })
    expect(frozen.tails.map((tail) => tail.id).sort()).toEqual([dragged, 'split-tail'].sort())
    expect(frozen.pageRect).toEqual({ left: 100, top: 40, width: 800, height: 600 })

    const expanded = captureDropGeometry(asRoot(root), { ...state, expandedPaneId: target })!
    expect(expanded.panes.find((pane) => pane.paneId === target)?.rect).toEqual({
      left: 100,
      top: 40,
      width: 800,
      height: 600,
    })
  })
})
