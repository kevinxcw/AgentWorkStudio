import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PANE_LAYOUT_MOTION,
  PANE_FULLSCREEN_MOTION,
  browserPaneMotion,
} from '../src/client/ui/paneMotion'

class FakeAnimation {
  readonly finished: Promise<void>
  cancelCount = 0
  resolve!: () => void
  reject!: (reason: unknown) => void

  constructor() {
    this.finished = new Promise<void>((resolve, reject) => {
      this.resolve = resolve
      this.reject = reject
    })
  }

  cancel(): void {
    this.cancelCount += 1
    this.reject(new Error('cancelled'))
  }
}

const from = { left: 20, top: 80, width: 300, height: 200 }
const to = { left: 0, top: 0, width: 800, height: 600 }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('full-screen pane motion driver', () => {
  it('animates the stable host box with matched enter/exit timing and reports natural completion', async () => {
    const animation = new FakeAnimation()
    const animate = vi.fn(() => animation as unknown as Animation)
    const host = { animate } as unknown as HTMLElement
    const onFinish = vi.fn()

    const entering = browserPaneMotion(host, from, to, 'expanding', onFinish)
    expect(entering).not.toBeNull()
    expect(animate).toHaveBeenCalledWith(
      [
        { left: '20px', top: '80px', width: '300px', height: '200px' },
        { left: '0px', top: '0px', width: '800px', height: '600px' },
      ],
      {
        duration: 300,
        easing: 'cubic-bezier(0.2, 0.75, 0.25, 1)',
        fill: 'both',
      },
    )
    expect(onFinish).not.toHaveBeenCalled()
    animation.resolve()
    await animation.finished
    await Promise.resolve()
    expect(onFinish).toHaveBeenCalledTimes(1)
    entering?.cancel()
    expect(animation.cancelCount).toBe(1)

    const retractAnimation = new FakeAnimation()
    animate.mockReturnValueOnce(retractAnimation as unknown as Animation)
    const retracting = browserPaneMotion(host, to, from, 'retracting', onFinish)
    expect(retracting).not.toBeNull()
    expect(animate).toHaveBeenLastCalledWith(
      [
        { left: '0px', top: '0px', width: '800px', height: '600px' },
        { left: '20px', top: '80px', width: '300px', height: '200px' },
      ],
      {
        duration: 240,
        easing: 'cubic-bezier(0.2, 0.75, 0.25, 1)',
        fill: 'both',
      },
    )
    expect(PANE_FULLSCREEN_MOTION.expanding.duration).toBeGreaterThan(
      PANE_FULLSCREEN_MOTION.retracting.duration,
    )
  })

  it('does not report a cancelled animation as finished', async () => {
    const animation = new FakeAnimation()
    const host = { animate: vi.fn(() => animation as unknown as Animation) } as unknown as HTMLElement
    const onFinish = vi.fn()
    const handle = browserPaneMotion(host, from, to, 'expanding', onFinish)
    handle?.cancel()
    await Promise.resolve()
    await Promise.resolve()
    expect(animation.cancelCount).toBe(1)
    expect(onFinish).not.toHaveBeenCalled()
  })

  it('glides changed host boxes with a soft settle and never transforms workspace content', () => {
    const movingAnimation = new FakeAnimation()
    const animate = vi.fn(
      (_frames: Keyframe[], _options: KeyframeAnimationOptions) =>
        movingAnimation as unknown as Animation,
    )
    const host = { animate } as unknown as HTMLElement
    const finish = vi.fn()
    browserPaneMotion(host, from, to, 'moving', finish)
    expect(animate).toHaveBeenCalledWith(
      [
        { left: '20px', top: '80px', width: '300px', height: '200px' },
        { left: '0px', top: '0px', width: '800px', height: '600px' },
      ],
      {
        duration: PANE_LAYOUT_MOTION.moving.duration,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'both',
      },
    )
    expect(PANE_LAYOUT_MOTION.moving.duration).toBeGreaterThan(
      PANE_LAYOUT_MOTION.leaving.duration,
    )

    const enteringAnimation = new FakeAnimation()
    animate.mockReturnValueOnce(enteringAnimation as unknown as Animation)
    browserPaneMotion(host, from, to, 'entering-next', finish)
    expect(animate).toHaveBeenLastCalledWith(
      [
        { opacity: 0, transform: 'translate3d(28px, 8px, 0)' },
        { opacity: 1, transform: 'translate3d(-2.24px, -1.5px, 0)', offset: 0.72 },
        { opacity: 1, transform: 'translate3d(0px, 0px, 0)' },
      ],
      {
        duration: PANE_LAYOUT_MOTION.entering.duration,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'both',
      },
    )
    const enteringFrames = animate.mock.calls.at(-1)?.[0] ?? []
    expect(enteringFrames.every((frame) => !String(frame.transform).includes('scale'))).toBe(true)

    const leavingAnimation = new FakeAnimation()
    animate.mockReturnValueOnce(leavingAnimation as unknown as Animation)
    browserPaneMotion(host, from, to, 'leaving-previous', finish)
    expect(animate).toHaveBeenLastCalledWith(
      [
        { opacity: 1, transform: 'translate3d(0px, 0px, 0)' },
        { opacity: 0, transform: 'translate3d(20.16px, 3px, 0)' },
      ],
      {
        duration: PANE_LAYOUT_MOTION.leaving.duration,
        easing: 'cubic-bezier(0.4, 0, 0.9, 0.45)',
        fill: 'both',
      },
    )
  })

  it('returns no motion for reduced-motion users or hosts without the Web Animations API', () => {
    const animate = vi.fn()
    const host = { animate } as unknown as HTMLElement
    vi.stubGlobal('window', {
      matchMedia: vi.fn(() => ({ matches: true })),
    })
    expect(browserPaneMotion(host, from, to, 'expanding', vi.fn())).toBeNull()
    expect(animate).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
    vi.stubGlobal('window', {
      matchMedia: vi.fn(() => ({ matches: false })),
    })
    expect(browserPaneMotion({} as HTMLElement, from, to, 'expanding', vi.fn())).toBeNull()
  })
})
