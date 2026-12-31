import { beforeEach, describe, expect, it } from 'vitest'
import { PaneHostRegistry } from '../src/client/ui/paneHosts'
import type {
  PaneMotionDriver,
  PaneMotionKind,
  PaneRect,
} from '../src/client/ui/paneMotion'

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

function fakeRegistry(motionDriver?: PaneMotionDriver): {
  registry: PaneHostRegistry
  element: (name: string, rect?: FakeRect) => HTMLElement
} {
  const registry = new PaneHostRegistry(
    (paneId) => new FakeElement(`host:${paneId}`) as unknown as HTMLElement,
    motionDriver,
  )
  return {
    registry,
    element: (name, rect) => new FakeElement(name, rect) as unknown as HTMLElement,
  }
}

interface RecordedMotion {
  hostName: string
  from: PaneRect
  to: PaneRect
  kind: PaneMotionKind
  finish: () => void
  cancelCount: number
}

function recordingMotionDriver(): {
  motions: RecordedMotion[]
  driver: PaneMotionDriver
} {
  const motions: RecordedMotion[] = []
  const driver: PaneMotionDriver = (host, from, to, kind, onFinish) => {
    const motion: RecordedMotion = {
      hostName: (host as unknown as FakeElement).name,
      from,
      to,
      kind,
      finish: onFinish,
      cancelCount: 0,
    }
    motions.push(motion)
    return {
      cancel: () => {
        motion.cancelCount += 1
      },
    }
  }
  return { motions, driver }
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

  it('expands the stable host from its slot to the layer and settles on the final bounds', () => {
    const { motions, driver } = recordingMotionDriver()
    const { registry, element } = fakeRegistry(driver)
    const layer = element('layer', { left: 100, top: 50, width: 800, height: 600 })
    registry.setLayer(layer)
    const host = registry.hostFor('browser') as unknown as FakeElement
    registry.updateLayout([{ paneId: 'browser', pageId: 'page-one' }], 'page-one', null)
    registry.attach('browser', element('anchor', { left: 120, top: 130, width: 300, height: 200 }))
    registry.sync()
    expect(host.style).toMatchObject({ left: '20px', top: '80px', width: '300px', height: '200px' })
    host.rect = { left: 120, top: 130, width: 300, height: 200 }

    registry.updateLayout([{ paneId: 'browser', pageId: 'page-one' }], 'page-one', 'browser')
    expect(motions).toHaveLength(1)
    expect(motions[0]).toMatchObject({
      hostName: 'host:browser',
      from: { left: 20, top: 80, width: 300, height: 200 },
      to: { left: 0, top: 0, width: 800, height: 600 },
      kind: 'expanding',
      cancelCount: 0,
    })
    expect(host.style).toMatchObject({ left: '0px', top: '0px', width: '800px', height: '600px' })
    expect((layer as unknown as FakeElement).attributes.get('data-pane-fullscreen-motion')).toBe('expanding')
    expect(host.attributes.get('data-pane-motion-host')).toBe('true')
    expect(registry.isAnimatingPane('browser')).toBe(true)

    motions[0].finish()
    expect(motions[0].cancelCount).toBe(1)
    expect(registry.isAnimatingPane('browser')).toBe(false)
    expect(layer.hasAttribute('data-pane-fullscreen-motion')).toBe(false)
    expect(host.hasAttribute('data-pane-motion-host')).toBe(false)
    expect(host.style).toMatchObject({ left: '0px', top: '0px', width: '800px', height: '600px' })
  })

  it('retracts to the original slot and reverses from the current visual box before settling', () => {
    const { motions, driver } = recordingMotionDriver()
    const { registry, element } = fakeRegistry(driver)
    const layer = element('layer', { left: 100, top: 50, width: 800, height: 600 })
    registry.setLayer(layer)
    const host = registry.hostFor('browser') as unknown as FakeElement
    const placements = [{ paneId: 'browser', pageId: 'page-one' }]
    registry.updateLayout(placements, 'page-one', null)
    registry.attach('browser', element('anchor', { left: 120, top: 130, width: 300, height: 200 }))
    registry.sync()
    host.rect = { left: 120, top: 130, width: 300, height: 200 }
    registry.updateLayout(placements, 'page-one', 'browser')
    expect(registry.isAnimatingPane('browser')).toBe(true)

    // Simulate the Web Animation being halfway through expansion. The host's
    // inline box is already the final full layer; only its visual box is mid-way.
    host.rect = { left: 110, top: 90, width: 550, height: 400 }
    registry.updateLayout(placements, 'page-one', null)
    expect(motions).toHaveLength(2)
    expect(motions[0].cancelCount).toBe(1)
    expect(motions[1]).toMatchObject({
      hostName: 'host:browser',
      from: { left: 10, top: 40, width: 550, height: 400 },
      to: { left: 20, top: 80, width: 300, height: 200 },
      kind: 'retracting',
    })
    expect((layer as unknown as FakeElement).attributes.get('data-pane-fullscreen-motion')).toBe('retracting')
    expect(host.attributes.get('data-pane-motion-host')).toBe('true')
    expect(host.style).toMatchObject({ left: '20px', top: '80px', width: '300px', height: '200px' })

    // Clicking fullscreen again during retraction reverses from the current box.
    host.rect = { left: 115, top: 95, width: 450, height: 350 }
    registry.updateLayout(placements, 'page-one', 'browser')
    expect(motions).toHaveLength(3)
    expect(motions[1].cancelCount).toBe(1)
    expect(motions[2]).toMatchObject({
      from: { left: 15, top: 45, width: 450, height: 350 },
      to: { left: 0, top: 0, width: 800, height: 600 },
      kind: 'expanding',
    })
    expect((layer as unknown as FakeElement).attributes.get('data-pane-fullscreen-motion')).toBe('expanding')
    expect(registry.isAnimatingPane('browser')).toBe(true)
    expect(registry.isAnimatingPane('terminal')).toBe(false)

    motions[2].finish()
    expect(registry.isAnimatingPane('browser')).toBe(false)
    expect(layer.hasAttribute('data-pane-fullscreen-motion')).toBe(false)
    expect(host.hasAttribute('data-pane-motion-host')).toBe(false)
  })

  it('skips motion when unavailable and cleans motion attributes on cancel or close', () => {
    const noMotion = fakeRegistry(() => null)
    const layer = noMotion.element('layer', { left: 0, top: 0, width: 800, height: 600 })
    noMotion.registry.setLayer(layer)
    const host = noMotion.registry.hostFor('browser') as unknown as FakeElement
    noMotion.registry.updateLayout([{ paneId: 'browser', pageId: 'page-one' }], 'page-one', null)
    noMotion.registry.attach('browser', noMotion.element('anchor', { left: 0, top: 0, width: 400, height: 600 }))
    noMotion.registry.sync()
    host.rect = { left: 0, top: 0, width: 400, height: 600 }
    noMotion.registry.updateLayout([{ paneId: 'browser', pageId: 'page-one' }], 'page-one', 'browser')
    expect(noMotion.registry.isAnimatingPane('browser')).toBe(false)
    expect(layer.hasAttribute('data-pane-fullscreen-motion')).toBe(false)
    expect(host.hasAttribute('data-pane-motion-host')).toBe(false)
    expect(host.style).toMatchObject({ left: '0px', top: '0px', width: '800px', height: '600px' })

    const { motions, driver } = recordingMotionDriver()
    const cancelling = fakeRegistry(driver)
    const cancelLayer = cancelling.element('layer', { left: 0, top: 0, width: 800, height: 600 })
    cancelling.registry.setLayer(cancelLayer)
    const closingHost = cancelling.registry.hostFor('browser') as unknown as FakeElement
    cancelling.registry.updateLayout([{ paneId: 'browser', pageId: 'page-one' }], 'page-one', null)
    cancelling.registry.attach('browser', cancelling.element('anchor', { left: 0, top: 0, width: 400, height: 600 }))
    cancelling.registry.sync()
    closingHost.rect = { left: 0, top: 0, width: 400, height: 600 }
    cancelling.registry.updateLayout([{ paneId: 'browser', pageId: 'page-one' }], 'page-one', 'browser')
    expect(cancelling.registry.isAnimatingPane('browser')).toBe(true)
    cancelling.registry.retain(new Set())
    expect(motions[0].cancelCount).toBe(1)
    expect(cancelling.registry.isAnimatingPane('browser')).toBe(false)
    expect(cancelLayer.hasAttribute('data-pane-fullscreen-motion')).toBe(false)
    expect(closingHost.hasAttribute('data-pane-motion-host')).toBe(false)
    expect(closingHost.parentNode).toBeNull()
  })

  it('glides changed window boxes during structural reflow and skips split-drag updates', () => {
    const { motions, driver } = recordingMotionDriver()
    const { registry, element } = fakeRegistry(driver)
    const layer = element('layer', { left: 100, top: 50, width: 800, height: 600 })
    registry.setLayer(layer)
    const first = registry.hostFor('first') as unknown as FakeElement
    const second = registry.hostFor('second') as unknown as FakeElement
    const placements = [
      { paneId: 'first', pageId: 'page-one' },
      { paneId: 'second', pageId: 'page-one' },
    ]
    const firstAnchor = element(
      'first-anchor',
      { left: 120, top: 70, width: 390, height: 500 },
    ) as unknown as FakeElement
    const secondAnchor = element(
      'second-anchor',
      { left: 520, top: 70, width: 380, height: 500 },
    ) as unknown as FakeElement
    registry.updateLayout(placements, 'page-one', null)
    registry.attach('first', firstAnchor as unknown as HTMLElement)
    registry.attach('second', secondAnchor as unknown as HTMLElement)
    registry.sync()
    first.rect = { left: 120, top: 70, width: 390, height: 500 }
    second.rect = { left: 520, top: 70, width: 380, height: 500 }

    firstAnchor.rect = { left: 120, top: 70, width: 300, height: 500 }
    secondAnchor.rect = { left: 430, top: 70, width: 470, height: 500 }
    registry.updateLayout(placements, 'page-one', null)
    // Split-drag/collapse geometry changes stay immediate.
    expect(motions).toHaveLength(0)
    registry.updateLayout(placements, 'page-one', null, { animateReflow: true })
    expect(motions).toHaveLength(2)
    expect(motions.find((motion) => motion.hostName === 'host:first')).toMatchObject({
      kind: 'moving',
      from: { left: 20, top: 20, width: 390, height: 500 },
      to: { left: 20, top: 20, width: 300, height: 500 },
    })
    expect(motions.find((motion) => motion.hostName === 'host:second')).toMatchObject({
      kind: 'moving',
      from: { left: 420, top: 20, width: 380, height: 500 },
      to: { left: 330, top: 20, width: 470, height: 500 },
    })
    expect(first.attributes.get('data-pane-motion-kind')).toBe('moving')
    expect((layer as unknown as FakeElement).hasAttribute('data-pane-fullscreen-motion')).toBe(false)
    expect(registry.isAnimatingPane('first')).toBe(true)
    expect(registry.isAnimatingPane('second')).toBe(true)

    // An interrupted move captures the current visual box before retargeting.
    first.rect = { left: 115, top: 68, width: 340, height: 500 }
    firstAnchor.rect = { left: 120, top: 70, width: 350, height: 500 }
    secondAnchor.rect = { left: 480, top: 70, width: 420, height: 500 }
    registry.updateLayout(placements, 'page-one', null, { animateReflow: true })
    expect(motions).toHaveLength(4)
    expect(motions[0].cancelCount).toBe(1)
    expect(motions[1].cancelCount).toBe(1)
    expect(motions[2]).toMatchObject({
      kind: 'moving',
      from: { left: 15, top: 18, width: 340, height: 500 },
      to: { left: 20, top: 20, width: 350, height: 500 },
    })

    for (const motion of motions.slice(2)) motion.finish()
    expect(registry.isAnimatingPane('first')).toBe(false)
    expect(registry.isAnimatingPane('second')).toBe(false)
    expect(first.hasAttribute('data-pane-motion-host')).toBe(false)
    expect(first.hasAttribute('data-pane-motion-kind')).toBe(false)
  })

  it('glides live drag-preview reflow with FLIP while normal reflow keeps geometry tweens', () => {
    const { motions, driver } = recordingMotionDriver()
    const { registry, element } = fakeRegistry(driver)
    const layer = element('layer', { left: 100, top: 50, width: 800, height: 600 })
    registry.setLayer(layer)
    const first = registry.hostFor('first') as unknown as FakeElement
    const second = registry.hostFor('second') as unknown as FakeElement
    const placements = [
      { paneId: 'first', pageId: 'page-one' },
      { paneId: 'second', pageId: 'page-one' },
    ]
    const firstAnchor = element('first-anchor', { left: 120, top: 70, width: 390, height: 500 })
    const secondAnchor = element('second-anchor', { left: 520, top: 70, width: 380, height: 500 })
    registry.updateLayout(placements, 'page-one', null)
    registry.attach('first', firstAnchor as unknown as HTMLElement)
    registry.attach('second', secondAnchor as unknown as HTMLElement)
    registry.sync()
    first.rect = { left: 120, top: 70, width: 390, height: 500 }
    second.rect = { left: 520, top: 70, width: 380, height: 500 }
    ;(firstAnchor as unknown as FakeElement).rect = { left: 120, top: 70, width: 300, height: 500 }
    ;(secondAnchor as unknown as FakeElement).rect = { left: 430, top: 70, width: 470, height: 500 }

    registry.updateLayout(placements, 'page-one', null, {
      animateReflow: true,
      previewReflow: true,
    })
    expect(motions).toHaveLength(2)
    expect(motions.every((motion) => motion.kind === 'gliding')).toBe(true)
    expect(motions.find((motion) => motion.hostName === 'host:first')).toMatchObject({
      from: { left: 20, top: 20, width: 390, height: 500 },
      to: { left: 20, top: 20, width: 300, height: 500 },
    })
    expect(motions.find((motion) => motion.hostName === 'host:second')).toMatchObject({
      from: { left: 420, top: 20, width: 380, height: 500 },
      to: { left: 330, top: 20, width: 470, height: 500 },
    })
    expect(first.style).toMatchObject({ left: '20px', width: '300px' })
    expect(second.style).toMatchObject({ left: '330px', width: '470px' })
    expect(first.attributes.get('data-pane-motion-kind')).toBe('gliding')
    expect(second.attributes.get('data-pane-motion-kind')).toBe('gliding')
    expect(registry.isAnimatingPane('first')).toBe(true)
    expect(registry.isAnimatingPane('second')).toBe(true)
    for (const motion of motions) motion.finish()
    expect(registry.isAnimatingPane('first')).toBe(false)
    expect(registry.isAnimatingPane('second')).toBe(false)

    // The same structural change still animates outside a live drag preview.
    ;(firstAnchor as unknown as FakeElement).rect = { left: 120, top: 70, width: 360, height: 500 }
    ;(secondAnchor as unknown as FakeElement).rect = { left: 490, top: 70, width: 410, height: 500 }
    registry.updateLayout(placements, 'page-one', null, { animateReflow: true })
    expect(motions).toHaveLength(4)
    expect(motions.slice(2).every((motion) => motion.kind === 'moving')).toBe(true)
  })

  it('slides a leaving workspace out, enters a new workspace and carries a moved pane between them', () => {
    const { motions, driver } = recordingMotionDriver()
    const { registry, element } = fakeRegistry(driver)
    const layer = element('layer', { left: 0, top: 0, width: 800, height: 600 })
    registry.setLayer(layer)
    const oldLeft = registry.hostFor('old-left') as unknown as FakeElement
    const moved = registry.hostFor('moved') as unknown as FakeElement
    const incoming = registry.hostFor('incoming') as unknown as FakeElement
    registry.updateLayout([
      { paneId: 'old-left', pageId: 'old' },
      { paneId: 'moved', pageId: 'old' },
      { paneId: 'incoming', pageId: 'next' },
    ], 'old', null)
    registry.attach('old-left', element('old-left-anchor', { left: 10, top: 10, width: 380, height: 580 }))
    registry.attach('moved', element('moved-anchor', { left: 410, top: 10, width: 380, height: 580 }))
    registry.attach('incoming', element('incoming-anchor', { left: 10, top: 10, width: 300, height: 240 }))
    registry.sync()
    oldLeft.rect = { left: 10, top: 10, width: 380, height: 580 }
    moved.rect = { left: 410, top: 10, width: 380, height: 580 }
    expect(incoming.style.visibility).toBe('hidden')

    // The moved pane leaves the old page and joins the newly active page in
    // the same host; the untouched sibling leaves, the new arrival enters.
    const oldLeftAnchor = element(
      'old-left-anchor',
      { left: 10, top: 10, width: 380, height: 580 },
    ) as unknown as FakeElement
    const movedAnchor = element(
      'moved-anchor',
      { left: 10, top: 10, width: 780, height: 580 },
    ) as unknown as FakeElement
    const incomingAnchor = element(
      'incoming-anchor',
      { left: 10, top: 10, width: 300, height: 240 },
    ) as unknown as FakeElement
    registry.attach('old-left', oldLeftAnchor as unknown as HTMLElement)
    registry.attach('moved', movedAnchor as unknown as HTMLElement)
    registry.attach('incoming', incomingAnchor as unknown as HTMLElement)
    registry.updateLayout([
      { paneId: 'old-left', pageId: 'old' },
      { paneId: 'moved', pageId: 'next' },
      { paneId: 'incoming', pageId: 'next' },
    ], 'next', null, { workspaceDirection: 'next' })

    expect(motions).toHaveLength(3)
    expect((layer as unknown as FakeElement).attributes.get('data-pane-workspace-motion')).toBe('next')
    expect(motions.find((motion) => motion.hostName === 'host:old-left')).toMatchObject({
      kind: 'leaving-next',
    })
    expect(motions.find((motion) => motion.hostName === 'host:moved')).toMatchObject({
      kind: 'moving',
      from: { left: 410, top: 10, width: 380, height: 580 },
      to: { left: 10, top: 10, width: 780, height: 580 },
    })
    expect(motions.find((motion) => motion.hostName === 'host:incoming')).toMatchObject({
      kind: 'entering-next',
    })
    // The leaving window stays painted at its old box and becomes inert.
    expect(oldLeft.style).toMatchObject({
      visibility: 'visible',
      left: '10px',
      top: '10px',
      width: '380px',
      height: '580px',
    })
    expect(oldLeft.inert).toBe(true)
    expect(oldLeft.attributes.get('data-pane-workspace-motion')).toBe('leaving-next')
    expect(moved.attributes.get('data-pane-motion-kind')).toBe('moving')
    expect(incoming.style.visibility).toBe('visible')
    expect(incoming.attributes.get('data-pane-workspace-motion')).toBe('entering-next')

    const leaving = motions.find((motion) => motion.hostName === 'host:old-left')!
    const entering = motions.find((motion) => motion.hostName === 'host:incoming')!
    const moving = motions.find((motion) => motion.hostName === 'host:moved')!
    leaving.finish()
    expect(oldLeft.style.visibility).toBe('hidden')
    expect(oldLeft.inert).toBe(true)
    expect(oldLeft.hasAttribute('data-pane-workspace-motion')).toBe(false)
    expect((layer as unknown as FakeElement).attributes.get('data-pane-workspace-motion')).toBe('next')
    entering.finish()
    moving.finish()
    expect(layer.hasAttribute('data-pane-workspace-motion')).toBe(false)
    expect(registry.isAnimatingPane('old-left')).toBe(false)
    expect(registry.isAnimatingPane('moved')).toBe(false)
    expect(registry.isAnimatingPane('incoming')).toBe(false)
    expect(moved.style).toMatchObject({ left: '10px', top: '10px', width: '780px', height: '580px' })
  })
})
