/**
 * Window motion for full-screen changes, layout reflow and workspace switches.
 *
 * Only the outer host's box is animated. The live pane stays mounted inside
 * that host, so Session/browser/terminal content reflows and paints in place
 * instead of being cloned or recreated. Interrupted geometry motions capture
 * the host's current visual box and begin the next motion from there.
 */

export type PaneFullscreenMotion = 'expanding' | 'retracting'
export type PaneWorkspaceDirection = 'next' | 'previous'
export type PaneWorkspaceMotionKind =
  | 'entering'
  | 'leaving'
  | 'entering-next'
  | 'entering-previous'
  | 'leaving-next'
  | 'leaving-previous'
export type PaneMotionKind =
  | PaneFullscreenMotion
  | 'moving'
  | 'gliding'
  | PaneWorkspaceMotionKind

export interface PaneRect {
  left: number
  top: number
  width: number
  height: number
}

export interface PaneMotionTiming {
  duration: number
  easing: string
}

export const PANE_FULLSCREEN_MOTION: Readonly<Record<PaneFullscreenMotion, PaneMotionTiming>> = {
  expanding: {
    duration: 300,
    easing: 'cubic-bezier(0.2, 0.75, 0.25, 1)',
  },
  retracting: {
    duration: 240,
    easing: 'cubic-bezier(0.2, 0.75, 0.25, 1)',
  },
}

export const PANE_LAYOUT_MOTION: Readonly<Record<'moving' | 'entering' | 'leaving', PaneMotionTiming>> = {
  moving: {
    duration: 360,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
  },
  entering: {
    duration: 380,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
  },
  leaving: {
    duration: 210,
    easing: 'cubic-bezier(0.4, 0, 0.9, 0.45)',
  },
}

/**
 * Live drag previews commit the final layout in one step and glide the stable
 * host from its old visual box with a compositor-friendly FLIP transform.
 * Scaling is temporary (the real content is already laid out at final size).
 */
export const PANE_PREVIEW_MOTION: Readonly<Record<'gliding', PaneMotionTiming>> = {
  gliding: {
    duration: 180,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
  },
}

export interface PaneMotionHandle {
  cancel(): void
}

export type PaneMotionDriver = (
  host: HTMLElement,
  from: PaneRect,
  to: PaneRect,
  kind: PaneMotionKind,
  onFinish: () => void,
) => PaneMotionHandle | null

export function prefersReducedPaneMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function rectFrames(from: PaneRect, to: PaneRect): Keyframe[] {
  const box = (rect: PaneRect) => ({
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${Math.max(0, rect.width)}px`,
    height: `${Math.max(0, rect.height)}px`,
  })
  return [box(from), box(to)]
}

function previewFlipFrames(from: PaneRect, to: PaneRect): Keyframe[] {
  const width = Math.max(1, to.width)
  const height = Math.max(1, to.height)
  const translateX = from.left - to.left
  const translateY = from.top - to.top
  const scaleX = from.width > 0 ? from.width / width : 1
  const scaleY = from.height > 0 ? from.height / height : 1
  return [
    {
      transform: `translate3d(${translateX}px, ${translateY}px, 0) scale(${scaleX}, ${scaleY})`,
      transformOrigin: '0 0',
    },
    {
      transform: 'translate3d(0px, 0px, 0) scale(1, 1)',
      transformOrigin: '0 0',
    },
  ]
}

function workspaceMotionFrames(kind: PaneWorkspaceMotionKind): Keyframe[] {
  const leaving = kind.startsWith('leaving')
  const direction = kind.endsWith('previous') ? -1 : 1
  const horizontal = kind === 'entering' || kind === 'leaving' ? 0 : direction * 28
  if (leaving) {
    return [
      { opacity: 1, transform: 'translate3d(0px, 0px, 0)' },
      {
        opacity: 0,
        transform: `translate3d(${-horizontal * 0.72}px, 3px, 0)`,
      },
    ]
  }
  return [
    { opacity: 0, transform: `translate3d(${horizontal}px, 8px, 0)` },
    {
      opacity: 1,
      transform: `translate3d(${-horizontal * 0.08}px, -1.5px, 0)`,
      offset: 0.72,
    },
    { opacity: 1, transform: 'translate3d(0px, 0px, 0)' },
  ]
}

/** Browser driver: compositor-frame updates through the Web Animations API. */
export const browserPaneMotion: PaneMotionDriver = (host, from, to, kind, onFinish) => {
  if (prefersReducedPaneMotion() || typeof host.animate !== 'function') return null
  const previewMotion = kind === 'gliding'
  if (previewMotion && (to.width <= 0 || to.height <= 0)) return null
  const geometryKind = kind === 'expanding' || kind === 'retracting' || kind === 'moving'
  const timing = previewMotion
    ? PANE_PREVIEW_MOTION.gliding
    : geometryKind
      ? kind === 'moving'
        ? PANE_LAYOUT_MOTION.moving
        : PANE_FULLSCREEN_MOTION[kind]
      : PANE_LAYOUT_MOTION[kind.startsWith('entering') ? 'entering' : 'leaving']
  const frames = previewMotion
    ? previewFlipFrames(from, to)
    : geometryKind
      ? rectFrames(from, to)
      : workspaceMotionFrames(kind as PaneWorkspaceMotionKind)
  const animation = host.animate(frames, {
    duration: timing.duration,
    easing: timing.easing,
    fill: 'both',
  })
  let cancelled = false
  let finished = false
  animation.finished.then(
    () => {
      if (cancelled || finished) return
      finished = true
      onFinish()
    },
    () => {
      // Cancellation is expected for interruption, drags, close and unmount.
    },
  )
  return {
    cancel() {
      if (cancelled) return
      cancelled = true
      animation.cancel()
    },
  }
}
