import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react'
import type {
  ClipboardEvent as ReactClipboardEvent,
  CompositionEvent as ReactCompositionEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'
import type {
  BrowserFramePayload,
  BrowserInputEvent,
  BrowserMouseButton,
} from '../../../shared/browser'
import { errorMessage, workbenchApi } from '../../api'

export interface BrowserSurfaceHandle {
  pushFrame(frame: BrowserFramePayload): void
  focus(): void
}

interface BrowserSurfaceProps {
  paneId: string
  title: string
  ready: boolean
  onInputError?: (message: string) => void
}

function modifiers(event: {
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}): number {
  return (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0)
}

function mouseButton(button: number): BrowserMouseButton {
  if (button === 0) return 'left'
  if (button === 1) return 'middle'
  if (button === 2) return 'right'
  if (button === 3) return 'back'
  if (button === 4) return 'forward'
  return 'none'
}

/**
 * Workbench shell around the independent renderer. The engine sends JPEG
 * frames; this component paints them and forwards only the user's own pointer,
 * wheel, keyboard and composition input for this pane.
 */
export const BrowserSurface = forwardRef<BrowserSurfaceHandle, BrowserSurfaceProps>(
  function BrowserSurface({ paneId, title, ready, onInputError }, ref) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null)
    const surfaceRef = useRef<HTMLDivElement | null>(null)
    const sinkRef = useRef<HTMLTextAreaElement | null>(null)
    const pendingFrameRef = useRef<BrowserFramePayload | null>(null)
    const decodingRef = useRef(false)
    const inputQueueRef = useRef<BrowserInputEvent[]>([])
    const flushScheduledRef = useRef(false)
    const onInputErrorRef = useRef(onInputError)
    const composingRef = useRef(false)

    useEffect(() => {
      onInputErrorRef.current = onInputError
    }, [onInputError])

    const drainFrames = useCallback(async (): Promise<void> => {
      if (decodingRef.current) return
      decodingRef.current = true
      try {
        while (pendingFrameRef.current) {
          const frame = pendingFrameRef.current
          pendingFrameRef.current = null
          try {
            const binary = atob(frame.data)
            const bytes = new Uint8Array(binary.length)
            for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
            const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
            const canvas = canvasRef.current
            if (canvas) {
              if (canvas.width !== bitmap.width) canvas.width = bitmap.width
              if (canvas.height !== bitmap.height) canvas.height = bitmap.height
              canvas.getContext('2d', { alpha: false })?.drawImage(bitmap, 0, 0)
            }
            bitmap.close()
          } catch {
            // A malformed or truncated one-off frame is skipped; the next
            // screencast frame replaces it without tearing down the pane.
          }
        }
      } finally {
        decodingRef.current = false
      }
    }, [])

    useImperativeHandle(ref, () => ({
      pushFrame(frame: BrowserFramePayload) {
        pendingFrameRef.current = frame
        if (!decodingRef.current) void drainFrames()
      },
      focus() {
        sinkRef.current?.focus()
      },
    }), [drainFrames])

    const flushInput = useCallback((): void => {
      flushScheduledRef.current = false
      const events = inputQueueRef.current.splice(0)
      if (events.length === 0) return
      void workbenchApi.browserInput(paneId, events).catch((error: unknown) => {
        onInputErrorRef.current?.(errorMessage(error))
      })
    }, [paneId])

    const enqueue = useCallback((event: BrowserInputEvent): void => {
      if (event.kind === 'mouse' && event.type === 'mouseMoved') {
        const last = inputQueueRef.current[inputQueueRef.current.length - 1]
        if (last?.kind === 'mouse' && last.type === 'mouseMoved') {
          inputQueueRef.current[inputQueueRef.current.length - 1] = event
          if (!flushScheduledRef.current) {
            flushScheduledRef.current = true
            requestAnimationFrame(flushInput)
          }
          return
        }
      }
      inputQueueRef.current.push(event)
      if (!flushScheduledRef.current) {
        flushScheduledRef.current = true
        requestAnimationFrame(flushInput)
      }
    }, [flushInput])

    useEffect(() => {
      const surface = surfaceRef.current
      if (!surface) return
      let timer: number | undefined
      const sendSize = (): void => {
        const rect = surface.getBoundingClientRect()
        const width = Math.max(80, Math.round(rect.width))
        const height = Math.max(80, Math.round(rect.height))
        void workbenchApi.browserResize(paneId, width, height).catch(() => undefined)
      }
      const observer = new ResizeObserver(() => {
        if (timer !== undefined) window.clearTimeout(timer)
        timer = window.setTimeout(sendSize, 80)
      })
      observer.observe(surface)
      sendSize()
      return () => {
        observer.disconnect()
        if (timer !== undefined) window.clearTimeout(timer)
      }
    }, [paneId, ready])

    useEffect(() => {
      const surface = surfaceRef.current
      if (!surface || !ready) return
      const onWheel = (event: WheelEvent): void => {
        event.preventDefault()
        const rect = surface.getBoundingClientRect()
        const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1
        const clientX = event.clientX - rect.left
        const clientY = event.clientY - rect.top
        enqueue({
          kind: 'mouse',
          type: 'mouseWheel',
          x: clientX,
          y: clientY,
          deltaX: event.deltaX * scale,
          deltaY: event.deltaY * scale,
          modifiers: modifiers(event),
        })
      }
      surface.addEventListener('wheel', onWheel, { passive: false })
      return () => surface.removeEventListener('wheel', onWheel)
    }, [enqueue, ready])

    useEffect(() => () => {
      inputQueueRef.current = []
      pendingFrameRef.current = null
    }, [])

    const point = (event: { clientX: number; clientY: number }): { x: number; y: number } => {
      const canvas = canvasRef.current
      if (!canvas) return { x: 0, y: 0 }
      const rect = canvas.getBoundingClientRect()
      const ratioX = rect.width > 0 ? canvas.width / rect.width : 1
      const ratioY = rect.height > 0 ? canvas.height / rect.height : 1
      return {
        x: Math.max(0, Math.min(canvas.width, (event.clientX - rect.left) * ratioX)),
        y: Math.max(0, Math.min(canvas.height, (event.clientY - rect.top) * ratioY)),
      }
    }

    const focusSink = (): void => {
      sinkRef.current?.focus({ preventScroll: true })
    }

    const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
      if (!ready) return
      event.preventDefault()
      focusSink()
      try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* capture is optional */ }
      const position = point(event)
      enqueue({
        kind: 'mouse',
        type: 'mousePressed',
        ...position,
        button: mouseButton(event.button),
        buttons: event.buttons,
        clickCount: Math.max(1, Math.min(3, event.detail)),
        modifiers: modifiers(event),
      })
    }

    const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
      if (!ready) return
      enqueue({
        kind: 'mouse',
        type: 'mouseMoved',
        ...point(event),
        button: 'none',
        buttons: event.buttons,
        modifiers: modifiers(event),
      })
    }

    const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
      if (!ready) return
      const position = point(event)
      enqueue({
        kind: 'mouse',
        type: 'mouseReleased',
        ...position,
        button: mouseButton(event.button),
        buttons: event.buttons,
        clickCount: Math.max(1, Math.min(3, event.detail)),
        modifiers: modifiers(event),
      })
      try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* capture was not held */ }
    }

    const keyEvent = (
      type: 'keyDown' | 'rawKeyDown' | 'keyUp',
      event: ReactKeyboardEvent<HTMLTextAreaElement>,
      text?: string,
    ): BrowserInputEvent => ({
      kind: 'key',
      type,
      key: event.key,
      code: event.code,
      modifiers: modifiers(event),
      windowsVirtualKeyCode: event.keyCode || 0,
      nativeVirtualKeyCode: event.keyCode || 0,
      autoRepeat: event.repeat,
      location: event.location,
      isKeypad: event.location === 3,
      ...(text === undefined ? {} : { text, unmodifiedText: text }),
    })

    const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>): void => {
      if (!ready) {
        event.preventDefault()
        return
      }
      if (event.nativeEvent.isComposing || composingRef.current || event.key === 'Process') return
      event.preventDefault()
      event.stopPropagation()
      const printable = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey
      if (event.key === 'v' && (event.metaKey || event.ctrlKey)) {
        const readClipboard = navigator.clipboard?.readText()
        if (readClipboard) {
          void readClipboard.then((text) => {
            if (text) enqueue({ kind: 'text', text })
          }).catch(() => {
            onInputErrorRef.current?.('无法读取系统剪贴板。')
          })
        }
        return
      }
      if (printable) {
        enqueue(keyEvent('keyDown', event, event.key))
      } else {
        enqueue(keyEvent('rawKeyDown', event))
      }
    }

    const onKeyUp = (event: ReactKeyboardEvent<HTMLTextAreaElement>): void => {
      if (!ready || event.nativeEvent.isComposing || composingRef.current) return
      event.preventDefault()
      enqueue(keyEvent('keyUp', event))
    }

    const onCompositionStart = (): void => {
      composingRef.current = true
    }
    const onCompositionUpdate = (event: ReactCompositionEvent<HTMLTextAreaElement>): void => {
      const text = event.data.slice(0, 20_000)
      enqueue({ kind: 'composition', text, selectionStart: text.length, selectionEnd: text.length })
    }
    const onCompositionEnd = (event: ReactCompositionEvent<HTMLTextAreaElement>): void => {
      composingRef.current = false
      enqueue({ kind: 'composition-clear' })
      if (event.data) enqueue({ kind: 'text', text: event.data.slice(0, 20_000) })
      if (sinkRef.current) sinkRef.current.value = ''
    }

    const onPaste = (event: ReactClipboardEvent<HTMLTextAreaElement>): void => {
      if (!ready) return
      event.preventDefault()
      const text = event.clipboardData.getData('text/plain')
      if (text) enqueue({ kind: 'text', text: text.slice(0, 200_000) })
    }

    return (
      <div
        ref={surfaceRef}
        className="browser-surface"
        data-testid="browser-surface"
        onMouseDown={() => { if (ready) focusSink() }}
      >
        <canvas
          ref={canvasRef}
          className="browser-canvas"
          data-testid="browser-canvas"
          role="img"
          aria-label={title ? `网页画面：${title}` : '本地浏览器网页画面'}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => { if (sinkRef.current) sinkRef.current.focus() }}
          onPointerLeave={() => undefined}
          onContextMenu={(event) => event.preventDefault()}
        />
        <textarea
          ref={sinkRef}
          className="browser-input-sink"
          aria-label={title ? `网页键盘输入：${title}` : '本地浏览器键盘输入'}
          tabIndex={0}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onCompositionStart={onCompositionStart}
          onCompositionUpdate={onCompositionUpdate}
          onCompositionEnd={onCompositionEnd}
          onPaste={onPaste}
          onInput={(event) => {
            if (!composingRef.current) event.currentTarget.value = ''
          }}
        />
      </div>
    )
  },
)
