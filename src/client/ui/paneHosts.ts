/**
 * Keeps each workbench window in a stable DOM host above the layout tree.
 *
 * Layout leaves and splits are rebuilt when a window is moved, split or
 * resized. If React owned the window chrome below that changing tree, those
 * layout edits would remount the pane, destroying a browser WebView and
 * resetting its document to the top. Instead each layout leaf is only an
 * empty geometry anchor. Window portals render into hosts that stay attached
 * to one persistent layer for their whole lifetime; updates only copy the
 * anchor's viewport rectangle onto the host. Never reparent a host or detach
 * its subtree: moving a live WebView ancestor can lose its guest process.
 */
import {
  browserPaneMotion,
  type PaneFullscreenMotion,
  type PaneMotionDriver,
  type PaneMotionHandle,
  type PaneRect,
} from './paneMotion'

export class PaneHostRegistry {
  private readonly hosts = new Map<string, HTMLElement>()
  private readonly anchors = new Map<string, HTMLElement>()
  private placements = new Map<string, string>()
  private bounds = new Map<string, PaneRect>()
  private layer: HTMLElement | null = null
  private activePageId: string | null = null
  private expandedPaneId: string | null = null
  private observer: ResizeObserver | null = null
  private readonly observed = new Set<Element>()
  private activeMotion: {
    token: number
    paneId: string
    kind: PaneFullscreenMotion
    handle: PaneMotionHandle | null
  } | null = null
  private motionToken = 0

  constructor(
    private readonly createHost: (paneId: string) => HTMLElement = defaultPaneHost,
    private readonly motionDriver: PaneMotionDriver = browserPaneMotion,
  ) {}

  hostFor(paneId: string): HTMLElement {
    let host = this.hosts.get(paneId)
    if (!host) {
      host = this.createHost(paneId)
      this.hosts.set(paneId, host)
      if (this.layer) this.layer.appendChild(host)
    }
    return host
  }

  setLayer(node: HTMLElement | null): void {
    if (this.layer === node) return
    this.cancelActiveMotion()
    if (this.layer) this.unobserve(this.layer)
    this.layer = node
    if (!node) return
    this.observe(node)
    for (const host of this.hosts.values()) {
      if (host.parentNode !== node) node.appendChild(host)
    }
    this.sync()
  }

  updateLayout(
    placements: readonly { paneId: string; pageId: string }[],
    activePageId: string | null,
    expandedPaneId: string | null,
  ): void {
    const previousActivePageId = this.activePageId
    const previousExpandedPaneId = this.expandedPaneId
    const nextPlacements = new Map(placements.map(({ paneId, pageId }) => [paneId, pageId]))
    const motion = this.detectFullscreenMotion(
      nextPlacements,
      activePageId,
      previousActivePageId,
      previousExpandedPaneId,
      expandedPaneId,
    )
    // Capture the interpolated visual box before cancelling an in-flight
    // animation. Reversing mid-flight therefore starts where the window is.
    const from = motion
      ? this.readVisualRect(motion.paneId)
      : null
    this.cancelActiveMotion()
    this.placements = nextPlacements
    this.activePageId = activePageId
    this.expandedPaneId = expandedPaneId
    this.sync()
    if (!motion || !from) return
    const to = this.bounds.get(motion.paneId)
    if (!to || sameRect(from, to)) return
    this.startMotion(motion.paneId, motion.kind, from, to)
  }

  /** True while this pane owns the single full-screen enter/exit transition. */
  isAnimatingPane(paneId: string): boolean {
    return this.activeMotion?.paneId === paneId
  }

  private detectFullscreenMotion(
    nextPlacements: ReadonlyMap<string, string>,
    activePageId: string | null,
    previousActivePageId: string | null,
    previousExpandedPaneId: string | null,
    expandedPaneId: string | null,
  ): { paneId: string; kind: PaneFullscreenMotion } | null {
    if (previousActivePageId !== activePageId) return null
    const candidate =
      previousExpandedPaneId === null && expandedPaneId !== null
        ? { paneId: expandedPaneId, kind: 'expanding' as const }
        : previousExpandedPaneId !== null && expandedPaneId === null
          ? { paneId: previousExpandedPaneId, kind: 'retracting' as const }
          : null
    if (!candidate) return null
    if (this.placements.get(candidate.paneId) !== activePageId) return null
    if (nextPlacements.get(candidate.paneId) !== activePageId) return null
    if (!this.anchors.has(candidate.paneId) || !this.hosts.has(candidate.paneId)) return null
    return candidate
  }

  private readVisualRect(paneId: string): PaneRect | null {
    const host = this.hosts.get(paneId)
    const layer = this.layer
    if (!host || !layer) return null
    const layerRect = layer.getBoundingClientRect()
    const hostRect = host.getBoundingClientRect()
    const rect = {
      left: hostRect.left - layerRect.left,
      top: hostRect.top - layerRect.top,
      width: hostRect.width,
      height: hostRect.height,
    }
    return [rect.left, rect.top, rect.width, rect.height].every(Number.isFinite)
      ? rect
      : null
  }

  private startMotion(
    paneId: string,
    kind: PaneFullscreenMotion,
    from: PaneRect,
    to: PaneRect,
  ): void {
    const host = this.hosts.get(paneId)
    const layer = this.layer
    if (!host || !layer) return
    const token = ++this.motionToken
    this.activeMotion = { token, paneId, kind, handle: null }
    host.setAttribute('data-pane-motion-host', 'true')
    layer.setAttribute('data-pane-fullscreen-motion', kind)
    const handle = this.motionDriver(host, from, to, kind, () => this.finishMotion(token))
    if (!handle) {
      if (this.activeMotion?.token === token) {
        this.activeMotion = null
        host.removeAttribute('data-pane-motion-host')
        layer.removeAttribute('data-pane-fullscreen-motion')
      }
      return
    }
    if (this.activeMotion?.token === token) this.activeMotion.handle = handle
    else handle.cancel()
  }

  private finishMotion(token: number): void {
    const motion = this.activeMotion
    if (!motion || motion.token !== token) return
    this.activeMotion = null
    motion.handle?.cancel()
    this.hosts.get(motion.paneId)?.removeAttribute('data-pane-motion-host')
    this.layer?.removeAttribute('data-pane-fullscreen-motion')
    // Re-copy the authoritative target in case the layer resized meanwhile.
    this.sync()
  }

  private cancelActiveMotion(): void {
    const motion = this.activeMotion
    if (!motion) return
    // Clear ownership before cancelling: a driver must not report a cancelled
    // animation as completed.
    this.activeMotion = null
    motion.handle?.cancel()
    this.hosts.get(motion.paneId)?.removeAttribute('data-pane-motion-host')
    this.layer?.removeAttribute('data-pane-fullscreen-motion')
  }

  attach(paneId: string, anchor: HTMLElement): void {
    this.anchors.set(paneId, anchor)
    this.observe(anchor)
  }

  detach(paneId: string, anchor: HTMLElement): void {
    if (this.anchors.get(paneId) !== anchor) return
    this.anchors.delete(paneId)
    this.unobserve(anchor)
  }

  /** Drop only closed panes' hosts; live WebViews stay in their original layer. */
  retain(paneIds: ReadonlySet<string>): void {
    if (this.activeMotion && !paneIds.has(this.activeMotion.paneId)) {
      this.cancelActiveMotion()
    }
    let changed = false
    for (const [paneId, host] of this.hosts) {
      if (paneIds.has(paneId)) continue
      const anchor = this.anchors.get(paneId)
      if (anchor) this.unobserve(anchor)
      this.anchors.delete(paneId)
      this.placements.delete(paneId)
      this.hosts.delete(paneId)
      host.remove()
      changed = true
    }
    if (changed && this.layer) this.sync()
  }

  /** Copy geometry from the active page's anchors to the fixed portal hosts. */
  sync(): void {
    const layer = this.layer
    if (!layer) return
    if (this.activeMotion) {
      const moving = this.activeMotion.paneId
      const visible = this.placements.get(moving) === this.activePageId
        && this.anchors.has(moving)
      if (!visible) this.cancelActiveMotion()
    }
    const layerRect = layer.getBoundingClientRect()
    const bounds = new Map<string, PaneRect>()
    for (const [paneId, host] of this.hosts) {
      const pageId = this.placements.get(paneId)
      const anchor = this.anchors.get(paneId)
      if (!pageId || pageId !== this.activePageId || !anchor) {
        hideHost(host)
        continue
      }
      const expanded = this.expandedPaneId === paneId
      const anchorRect = expanded ? null : anchor.getBoundingClientRect()
      const left = expanded ? 0 : anchorRect!.left - layerRect.left
      const top = expanded ? 0 : anchorRect!.top - layerRect.top
      const width = expanded ? layerRect.width : anchorRect!.width
      const height = expanded ? layerRect.height : anchorRect!.height
      if (host.style.visibility !== 'visible') host.style.visibility = 'visible'
      if (host.style.pointerEvents !== 'auto') host.style.pointerEvents = 'auto'
      if (host.inert) host.inert = false
      if (host.hasAttribute('aria-hidden')) host.removeAttribute('aria-hidden')
      const heightValue = Math.max(0, height)
      host.style.left = `${left}px`
      host.style.top = `${top}px`
      host.style.width = `${Math.max(0, width)}px`
      host.style.height = `${heightValue}px`
      bounds.set(paneId, { left, top, width: Math.max(0, width), height: heightValue })
    }
    this.bounds = bounds
  }

  private observe(node: Element): void {
    if (this.observed.has(node)) return
    if (typeof ResizeObserver === 'undefined') return
    if (!this.observer) this.observer = new ResizeObserver(() => this.sync())
    this.observer.observe(node)
    this.observed.add(node)
  }

  private unobserve(node: Element): void {
    if (!this.observed.delete(node)) return
    this.observer?.unobserve(node)
  }
}

function sameRect(first: PaneRect, second: PaneRect): boolean {
  return Math.abs(first.left - second.left) < 0.5
    && Math.abs(first.top - second.top) < 0.5
    && Math.abs(first.width - second.width) < 0.5
    && Math.abs(first.height - second.height) < 0.5
}

function hideHost(host: HTMLElement): void {
  if (host.style.visibility !== 'hidden') host.style.visibility = 'hidden'
  if (host.style.pointerEvents !== 'none') host.style.pointerEvents = 'none'
  if (!host.inert) host.inert = true
  if (!host.hasAttribute('aria-hidden')) host.setAttribute('aria-hidden', 'true')
}

function defaultPaneHost(paneId: string): HTMLElement {
  const host = document.createElement('div')
  host.className = 'pane-host'
  host.dataset.paneHost = paneId
  hideHost(host)
  return host
}
