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
  type PaneMotionKind,
  type PaneRect,
  type PaneWorkspaceDirection,
  type PaneWorkspaceMotionKind,
} from './paneMotion'

export interface PaneLayoutMotionOptions {
  /** Provided only when the active workspace changed; drives enter/leave motion. */
  workspaceDirection?: PaneWorkspaceDirection
  /** True for structural edits, never for split-drag or collapse changes. */
  animateReflow?: boolean
  /**
   * Live drag preview: commit the final boxes once, then glide each changed
   * stable host from its previous visual box with transform-only FLIP.
   */
  previewReflow?: boolean
}

interface ActiveMotion {
  token: number
  paneId: string
  kind: PaneMotionKind
  handle: PaneMotionHandle | null
}

function isFullscreenMotion(kind: PaneMotionKind): kind is PaneFullscreenMotion {
  return kind === 'expanding' || kind === 'retracting'
}

function isWorkspaceMotion(kind: PaneMotionKind): kind is PaneWorkspaceMotionKind {
  return !isFullscreenMotion(kind) && kind !== 'moving' && kind !== 'gliding'
}

function isLeavingMotion(kind: PaneMotionKind): boolean {
  return kind === 'leaving'
    || kind === 'leaving-next'
    || kind === 'leaving-previous'
}

function workspaceDirectionFor(kind: PaneMotionKind): PaneWorkspaceDirection | null {
  if (kind === 'entering-next' || kind === 'leaving-next') return 'next'
  if (kind === 'entering-previous' || kind === 'leaving-previous') return 'previous'
  return null
}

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
  private activeMotions = new Map<string, ActiveMotion>()
  private retiringHosts = new Set<string>()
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
    this.cancelActiveMotions()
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
    options: PaneLayoutMotionOptions = {},
  ): void {
    const previousPlacements = this.placements
    const previousActivePageId = this.activePageId
    const previousExpandedPaneId = this.expandedPaneId
    const nextPlacements = new Map(placements.map(({ paneId, pageId }) => [paneId, pageId]))
    const workspaceSwitch = previousActivePageId !== null
      && previousActivePageId !== activePageId
      && options.workspaceDirection !== undefined
    const workspaceDirection = workspaceSwitch
      ? options.workspaceDirection ?? 'next'
      : null
    const previewReflow = options.previewReflow === true && !workspaceSwitch
    const fullscreenMotion = previewReflow
      ? null
      : this.detectFullscreenMotion(
          nextPlacements,
          activePageId,
          previousActivePageId,
          previousExpandedPaneId,
          expandedPaneId,
    )
    const reflowMotion = options.animateReflow === true
      && !previewReflow
      && !workspaceSwitch
    const needsBeforeRects = fullscreenMotion !== null || reflowMotion || previewReflow || workspaceSwitch
    const beforeRects = new Map<string, PaneRect>()
    if (needsBeforeRects) {
      for (const paneId of this.hosts.keys()) {
        if (previousPlacements.get(paneId) !== previousActivePageId) continue
        if (!this.anchors.has(paneId)) continue
        const rect = this.readVisualRect(paneId)
        if (rect) beforeRects.set(paneId, rect)
      }
    }
    const leavingPanes: string[] = []
    if (workspaceSwitch) {
      for (const paneId of this.hosts.keys()) {
        const wasVisible = previousPlacements.get(paneId) === previousActivePageId
          && this.anchors.has(paneId)
        const isVisibleNow = nextPlacements.get(paneId) === activePageId
          && this.anchors.has(paneId)
        if (wasVisible && !isVisibleNow) leavingPanes.push(paneId)
      }
    }
    // Capture interpolated visual boxes before cancelling an in-flight
    // animation. Interrupting therefore starts where the window currently is.
    this.cancelActiveMotions()
    this.retiringHosts = new Set(leavingPanes)
    this.placements = nextPlacements
    this.activePageId = activePageId
    this.expandedPaneId = expandedPaneId
    this.sync()

    if (workspaceSwitch && workspaceDirection) {
      for (const paneId of leavingPanes) {
        const from = beforeRects.get(paneId)
        if (!from) {
          this.retiringHosts.delete(paneId)
          this.sync()
          continue
        }
        this.startMotion(paneId, `leaving-${workspaceDirection}`, from, from)
      }
      for (const paneId of this.hosts.keys()) {
        if (!this.isActiveHost(paneId)) continue
        const to = this.bounds.get(paneId)
        if (!to) continue
        const from = beforeRects.get(paneId)
        if (!from) {
          // A host arriving in this workspace, or a newly attached pane.
          this.startMotion(paneId, `entering-${workspaceDirection}`, to, to)
          continue
        }
        // A window moved into a newly created/activated workspace stays in
        // the same host and glides from its old slot to the new bounds.
        if (!sameRect(from, to) && fullscreenMotion?.paneId !== paneId) {
          this.startMotion(paneId, 'moving', from, to)
        }
      }
      return
    }

    if (previewReflow) {
      for (const paneId of this.hosts.keys()) {
        if (!this.isActiveHost(paneId)) continue
        const to = this.bounds.get(paneId)
        const from = beforeRects.get(paneId)
        if (to && from && !sameRect(from, to)) {
          this.startMotion(paneId, 'gliding', from, to)
        }
      }
      return
    }

    if (fullscreenMotion) {
      const from = beforeRects.get(fullscreenMotion.paneId) ?? null
      const to = this.bounds.get(fullscreenMotion.paneId)
      if (from && to && !sameRect(from, to)) {
        this.startMotion(fullscreenMotion.paneId, fullscreenMotion.kind, from, to)
      }
    }
    if (!reflowMotion) return
    for (const paneId of this.hosts.keys()) {
      if (!this.isActiveHost(paneId)) continue
      if (fullscreenMotion?.paneId === paneId) continue
      const to = this.bounds.get(paneId)
      if (!to) continue
      const from = beforeRects.get(paneId)
      if (!from) {
        // Newly inserted or newly active in the same workspace.
        this.startMotion(paneId, 'entering', to, to)
      } else if (!sameRect(from, to)) {
        this.startMotion(paneId, 'moving', from, to)
      }
    }
  }

  /** True while this pane has any active full-screen, move or workspace motion. */
  isAnimatingPane(paneId: string): boolean {
    return this.activeMotions.has(paneId)
  }

  private isActiveHost(paneId: string): boolean {
    return this.placements.get(paneId) === this.activePageId
      && this.anchors.has(paneId)
      && this.hosts.has(paneId)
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
    kind: PaneMotionKind,
    from: PaneRect,
    to: PaneRect,
  ): void {
    const host = this.hosts.get(paneId)
    const layer = this.layer
    if (!host || !layer) return
    const previous = this.activeMotions.get(paneId)
    if (previous) this.cancelMotion(paneId)
    const token = ++this.motionToken
    const motion: ActiveMotion = { token, paneId, kind, handle: null }
    this.activeMotions.set(paneId, motion)
    if (isWorkspaceMotion(kind)) {
      host.setAttribute('data-pane-workspace-motion', kind)
    } else {
      host.setAttribute('data-pane-motion-host', 'true')
      host.setAttribute('data-pane-motion-kind', kind)
    }
    this.updateLayerMotionAttributes()
    const handle = this.motionDriver(host, from, to, kind, () => this.finishMotion(token))
    if (!handle) {
      if (this.activeMotions.get(paneId)?.token === token) {
        this.activeMotions.delete(paneId)
        this.retiringHosts.delete(paneId)
        this.clearHostMotionAttributes(host)
        this.updateLayerMotionAttributes()
        if (isLeavingMotion(kind)) hideHost(host)
        else this.sync()
      }
      return
    }
    if (this.activeMotions.get(paneId)?.token === token) motion.handle = handle
    else handle.cancel()
  }

  private finishMotion(token: number): void {
    let finished: ActiveMotion | null = null
    for (const motion of this.activeMotions.values()) {
      if (motion.token === token) {
        finished = motion
        break
      }
    }
    if (!finished) return
    this.activeMotions.delete(finished.paneId)
    if (isLeavingMotion(finished.kind)) this.retiringHosts.delete(finished.paneId)
    finished.handle?.cancel()
    const host = this.hosts.get(finished.paneId)
    if (host) this.clearHostMotionAttributes(host)
    this.updateLayerMotionAttributes()
    // Re-copy the authoritative target in case the layer resized meanwhile.
    this.sync()
  }

  private cancelMotion(paneId: string): void {
    const motion = this.activeMotions.get(paneId)
    if (!motion) return
    this.activeMotions.delete(paneId)
    this.retiringHosts.delete(paneId)
    motion.handle?.cancel()
    const host = this.hosts.get(paneId)
    if (host) this.clearHostMotionAttributes(host)
    this.updateLayerMotionAttributes()
  }

  private cancelActiveMotions(): void {
    this.retiringHosts.clear()
    if (this.activeMotions.size === 0) {
      this.updateLayerMotionAttributes()
      return
    }
    const motions = [...this.activeMotions.values()]
    this.activeMotions.clear()
    for (const motion of motions) {
      motion.handle?.cancel()
      const host = this.hosts.get(motion.paneId)
      if (host) this.clearHostMotionAttributes(host)
    }
    this.updateLayerMotionAttributes()
  }

  private updateLayerMotionAttributes(): void {
    const layer = this.layer
    if (!layer) return
    let fullscreen: PaneFullscreenMotion | null = null
    let workspaceDirection: PaneWorkspaceDirection | null = null
    for (const motion of this.activeMotions.values()) {
      if (isFullscreenMotion(motion.kind)) fullscreen = motion.kind
      const direction = workspaceDirectionFor(motion.kind)
      if (direction) workspaceDirection = direction
    }
    if (fullscreen) layer.setAttribute('data-pane-fullscreen-motion', fullscreen)
    else layer.removeAttribute('data-pane-fullscreen-motion')
    if (workspaceDirection) layer.setAttribute('data-pane-workspace-motion', workspaceDirection)
    else layer.removeAttribute('data-pane-workspace-motion')
  }

  private clearHostMotionAttributes(host: HTMLElement): void {
    host.removeAttribute('data-pane-motion-host')
    host.removeAttribute('data-pane-motion-kind')
    host.removeAttribute('data-pane-workspace-motion')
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
    for (const paneId of [...this.activeMotions.keys()]) {
      if (!paneIds.has(paneId)) this.cancelMotion(paneId)
    }
    let changed = false
    for (const [paneId, host] of this.hosts) {
      if (paneIds.has(paneId)) continue
      const anchor = this.anchors.get(paneId)
      if (anchor) this.unobserve(anchor)
      this.anchors.delete(paneId)
      this.placements.delete(paneId)
      this.retiringHosts.delete(paneId)
      this.activeMotions.delete(paneId)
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
    for (const [paneId, motion] of [...this.activeMotions]) {
      if (isLeavingMotion(motion.kind)) {
        if (!this.retiringHosts.has(paneId)) this.cancelMotion(paneId)
        continue
      }
      if (!this.isActiveHost(paneId)) this.cancelMotion(paneId)
    }
    const layerRect = layer.getBoundingClientRect()
    const bounds = new Map<string, PaneRect>()
    for (const [paneId, host] of this.hosts) {
      const pageId = this.placements.get(paneId)
      const anchor = this.anchors.get(paneId)
      if (
        this.retiringHosts.has(paneId)
        && pageId !== this.activePageId
      ) {
        // Keep a leaving workspace's live window painted at its old box until
        // its exit tween finishes; finish/cancel makes it hidden on the next sync.
        if (host.style.visibility !== 'visible') host.style.visibility = 'visible'
        if (host.style.pointerEvents !== 'none') host.style.pointerEvents = 'none'
        if (!host.inert) host.inert = true
        if (!host.hasAttribute('aria-hidden')) host.setAttribute('aria-hidden', 'true')
        continue
      }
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
