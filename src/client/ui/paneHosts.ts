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
export class PaneHostRegistry {
  private readonly hosts = new Map<string, HTMLElement>()
  private readonly anchors = new Map<string, HTMLElement>()
  private placements = new Map<string, string>()
  private layer: HTMLElement | null = null
  private activePageId: string | null = null
  private expandedPaneId: string | null = null
  private observer: ResizeObserver | null = null
  private readonly observed = new Set<Element>()

  constructor(
    private readonly createHost: (paneId: string) => HTMLElement = defaultPaneHost,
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
    this.placements = new Map(placements.map(({ paneId, pageId }) => [paneId, pageId]))
    this.activePageId = activePageId
    this.expandedPaneId = expandedPaneId
    this.sync()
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
    const layerRect = layer.getBoundingClientRect()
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
      host.style.left = `${left}px`
      host.style.top = `${top}px`
      host.style.width = `${Math.max(0, width)}px`
      host.style.height = `${Math.max(0, height)}px`
    }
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
