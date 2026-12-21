import { beforeEach, describe, expect, it } from 'vitest'
import { PaneHostRegistry } from '../src/client/ui/paneHosts'

interface FakeRect {
  left: number
  top: number
  width: number
  height: number
}

class FakeElement {
  parentNode: FakeElement | null = null
  children: FakeElement[] = []
  className = ''
  style: Record<string, string> = {}
  dataset: Record<string, string> = {}
  inert = false
  attributes = new Map<string, string>()
  constructor(readonly name: string, public rect: FakeRect = { left: 0, top: 0, width: 0, height: 0 }) {}

  appendChild(child: FakeElement): FakeElement {
    if (child.parentNode) child.parentNode.removeChild(child)
    child.parentNode = this
    this.children.push(child)
    return child
  }

  removeChild(child: FakeElement): FakeElement {
    const index = this.children.indexOf(child)
    if (index >= 0) this.children.splice(index, 1)
    if (child.parentNode === this) child.parentNode = null
    return child
  }

  remove(): void {
    this.parentNode?.removeChild(this)
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name)
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }

  getBoundingClientRect(): FakeRect {
    return this.rect
  }
}

function fakeRegistry(): {
  registry: PaneHostRegistry
  element: (name: string, rect?: FakeRect) => HTMLElement
} {
  const registry = new PaneHostRegistry(
    (paneId) => new FakeElement(`host:${paneId}`) as unknown as HTMLElement,
  )
  return {
    registry,
    element: (name, rect) => new FakeElement(name, rect) as unknown as HTMLElement,
  }
}

describe('stable pane hosts', () => {
  beforeEach(() => {
    delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver
  })

  it('keeps the same host mounted in one layer across anchor changes', () => {
    const { registry, element } = fakeRegistry()
    const layer = element('layer', { left: 100, top: 50, width: 800, height: 600 })
    const firstAnchor = element('first-anchor', { left: 120, top: 70, width: 300, height: 500 })
    const secondAnchor = element('second-anchor', { left: 500, top: 80, width: 380, height: 420 })
    registry.setLayer(layer)
    const host = registry.hostFor('browser')
    registry.updateLayout([{ paneId: 'browser', pageId: 'page-one' }], 'page-one', null)
    registry.attach('browser', firstAnchor)
    registry.sync()

    expect(host.parentNode).toBe(layer)
    expect(host.style).toMatchObject({
      visibility: 'visible',
      pointerEvents: 'auto',
      left: '20px',
      top: '20px',
      width: '300px',
      height: '500px',
    })
    expect((host as unknown as FakeElement).inert).toBe(false)

    registry.detach('browser', firstAnchor)
    expect(host.parentNode).toBe(layer)
    registry.attach('browser', secondAnchor)
    registry.sync()
    expect(registry.hostFor('browser')).toBe(host)
    expect(host.parentNode).toBe(layer)
    expect(host.style).toMatchObject({
      left: '400px',
      top: '30px',
      width: '380px',
      height: '420px',
    })
  })

  it('positions an expanded pane over the whole layer and hides inactive pages', () => {
    const { registry, element } = fakeRegistry()
    const layer = element('layer', { left: 100, top: 50, width: 800, height: 600 })
    registry.setLayer(layer)
    const host = registry.hostFor('browser')
    registry.updateLayout([{ paneId: 'browser', pageId: 'page-one' }], 'page-one', null)
    registry.attach('browser', element('anchor', { left: 120, top: 70, width: 300, height: 500 }))
    registry.sync()
    registry.updateLayout([{ paneId: 'browser', pageId: 'page-one' }], 'other-page', null)
    expect(host.style.visibility).toBe('hidden')
    expect(host.style.pointerEvents).toBe('none')
    expect((host as unknown as FakeElement).inert).toBe(true)
    expect(host.hasAttribute('aria-hidden')).toBe(true)

    registry.updateLayout([{ paneId: 'browser', pageId: 'page-one' }], 'page-one', 'browser')
    expect(host.style).toMatchObject({
      visibility: 'visible',
      pointerEvents: 'auto',
      left: '0px',
      top: '0px',
      width: '800px',
      height: '600px',
    })
    expect((host as unknown as FakeElement).inert).toBe(false)
    expect(host.hasAttribute('aria-hidden')).toBe(false)
  })

  it('prunes only closed panes so a reopened pane starts with a fresh host', () => {
    const { registry, element } = fakeRegistry()
    const layer = element('layer', { left: 0, top: 0, width: 800, height: 600 })
    registry.setLayer(layer)
    const browser = registry.hostFor('browser')
    const terminal = registry.hostFor('terminal')
    registry.updateLayout([
      { paneId: 'browser', pageId: 'page-one' },
      { paneId: 'terminal', pageId: 'page-one' },
    ], 'page-one', null)
    registry.attach('browser', element('browser-anchor', { left: 0, top: 0, width: 400, height: 600 }))
    registry.attach('terminal', element('terminal-anchor', { left: 400, top: 0, width: 400, height: 600 }))

    registry.retain(new Set(['terminal']))
    expect(browser.parentNode).toBeNull()
    expect(terminal.parentNode).toBe(layer)
    expect(registry.hostFor('browser')).not.toBe(browser)
    expect(registry.hostFor('terminal')).toBe(terminal)
  })
})
