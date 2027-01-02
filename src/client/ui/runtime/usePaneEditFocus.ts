import { useEffect, useRef } from 'react'
import {
  consumePaneEditFocus,
  getPaneEditFocusRequest,
  subscribePaneEditFocus,
  type PaneEditFocusRequest,
} from '../state/paneEditFocus'

const RETRY_WINDOW_MS = 5_000

/**
 * Run `attempt` when a keyboard shortcut asks this pane's text surface to take
 * focus. `attempt` returns true once it handled the request (focused, or the
 * surface deliberately does not accept text focus). It may return false while
 * the editor, terminal or Session composer is still mounting; bounded retries
 * cover React commit and asynchronous pane hydration without stealing focus
 * indefinitely.
 */
export function usePaneEditFocus(paneId: string, attempt: () => boolean): void {
  const attemptRef = useRef(attempt)
  attemptRef.current = attempt

  useEffect(() => {
    let frame = 0
    let activeNonce: number | null = null
    let deadline = 0

    const stopRetry = () => {
      if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
      frame = 0
      activeNonce = null
    }

    const retry = () => {
      frame = 0
      if (activeNonce === null) return
      const request = getPaneEditFocusRequest()
      if (!request || request.nonce !== activeNonce) {
        activeNonce = null
        return
      }
      if (attemptRef.current()) {
        consumePaneEditFocus(activeNonce)
        activeNonce = null
        return
      }
      if (Date.now() >= deadline) {
        activeNonce = null
        return
      }
      if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(retry)
    }

    const begin = (request: PaneEditFocusRequest) => {
      stopRetry()
      if (attemptRef.current()) {
        consumePaneEditFocus(request.nonce)
        return
      }
      activeNonce = request.nonce
      deadline = Date.now() + RETRY_WINDOW_MS
      if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(retry)
    }

    const unsubscribe = subscribePaneEditFocus((request) => {
      if (request.paneId === paneId) begin(request)
    })
    const pending = getPaneEditFocusRequest()
    if (pending?.paneId === paneId) begin(pending)
    return () => {
      unsubscribe()
      stopRetry()
    }
  }, [paneId])
}
