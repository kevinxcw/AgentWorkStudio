/**
 * Full-screen window expansion/retraction motion.
 *
 * Only the outer host's box is animated. The live pane stays mounted inside
 * that host, so Session/browser/terminal content reflows and paints in place
 * instead of being cloned, scaled or recreated. Interrupted motions capture
 * the host's current visual box and begin the reverse motion from there.
 */

export type PaneFullscreenMotion = 'expanding' | 'retracting'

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

export interface PaneMotionHandle {
  cancel(): void
}

export type PaneMotionDriver = (
  host: HTMLElement,
  from: PaneRect,
  to: PaneRect,
  kind: PaneFullscreenMotion,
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

/** Browser driver: compositor-frame updates through the Web Animations API. */
export const browserPaneMotion: PaneMotionDriver = (host, from, to, kind, onFinish) => {
  if (prefersReducedPaneMotion() || typeof host.animate !== 'function') return null
  const timing = PANE_FULLSCREEN_MOTION[kind]
  const animation = host.animate(rectFrames(from, to), {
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
