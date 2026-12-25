import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { FitAddon, Ghostty, Terminal } from 'ghostty-web'
import ghosttyWasmUrl from '../../assets/ghostty-vt.wasm?url'
import { AlertTriangle, LoaderCircle, RotateCcw } from 'lucide-react'
import { baseName } from '../state/workbench'
import {
  useWorkbench,
  useWorkbenchState,
  useWorkbenchTheme,
} from '../components/WorkbenchContext'
import {
  terminalFontFamilyValue,
  type TerminalSettings,
} from '../../../shared/workbenchSettings'
import {
  decodeTerminalChunk,
  getLocalTerminalRuntime,
} from '../runtime/localTerminalRuntime'
import { terminalThemeFor } from './terminalTheme'

let ghosttyPromise: Promise<Ghostty> | null = null

/**
 * Prefer an installed Nerd Font Mono for stable single-cell Powerline and
 * icon glyphs, then let the browser's font fallback cover CJK and emoji.
 * The Console settings can instead select Menlo or generic monospace.
 */
export const TERMINAL_FONT_FAMILY = [
  '"JetBrainsMono Nerd Font Mono"',
  '"JetBrainsMonoNL Nerd Font Mono"',
  '"JetBrains Mono"',
  '"Sarasa Mono SC"',
  '"SFMono-Regular"',
  'Menlo',
  '"Apple Symbols"',
  '"Apple Color Emoji"',
  'Consolas',
  'monospace',
].join(', ')

export const TERMINAL_FONT_SIZE = 13

export function getGhostty(): Promise<Ghostty> {
  if (!ghosttyPromise) ghosttyPromise = Ghostty.load(ghosttyWasmUrl)
  return ghosttyPromise
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

interface ParkedTerminalView {
  key: string
  terminal: Terminal
  owner: HTMLDivElement
  fitAddon: FitAddon
  inputSubscription: { dispose(): void }
  unsubscribeRuntime: () => void
  dispose: () => void
}

const parkedTerminalViews = new Map<string, ParkedTerminalView>()
const themeIdentities = new WeakMap<object, number>()
let nextThemeIdentity = 1
let terminalParkingLot: HTMLDivElement | null = null

/**
 * A detached canvas can lose its painted backing / line-editor layout when a
 * window is later reattached. Keep parked engines connected to the document in
 * an inert, invisible 1px lot outside the workbench instead; the pane body is
 * still genuinely unmounted and the layout tree never measures the lot.
 */
function getTerminalParkingLot(): HTMLDivElement {
  if (terminalParkingLot?.isConnected) return terminalParkingLot
  const lot = document.createElement('div')
  lot.id = 'aws-terminal-parking'
  lot.setAttribute('aria-hidden', 'true')
  lot.style.cssText = [
    'position:fixed',
    'left:-100000px',
    'top:0',
    'width:1px',
    'height:1px',
    'overflow:hidden',
    'visibility:hidden',
    'pointer-events:none',
    'contain:strict',
  ].join(';')
  document.body.appendChild(lot)
  terminalParkingLot = lot
  return lot
}

function identityForTheme(theme: unknown): string {
  if ((typeof theme === 'object' && theme !== null) || typeof theme === 'function') {
    const object = theme as object
    let id = themeIdentities.get(object)
    if (id === undefined) {
      id = nextThemeIdentity++
      themeIdentities.set(object, id)
    }
    return `object:${id}`
  }
  return `value:${String(theme)}`
}

function terminalViewKey(
  theme: unknown,
  settings: TerminalSettings,
  generation: number,
): string {
  // Font size/family and cursor blink are mutable Terminal options applied in
  // place on wake. Scrollback bounds are fixed when the VT is created, so the
  // new value takes effect on the next fresh renderer without tearing down a
  // live shell screen merely for changing a preference.
  void settings.scrollback
  return [generation, identityForTheme(theme)].join('|')
}

export const TerminalPane = memo(function TerminalPane({
  appId,
  paneId,
  pageId,
}: {
  appId: string
  paneId: string
  pageId: string
}) {
  const { dispatch } = useWorkbench()
  const app = useWorkbenchState((state) => state.apps[appId])
  const pageActive = useWorkbenchState((state) => state.activePageId === pageId)
  const terminalSettings = useWorkbenchState((state) => state.settings.terminal)
  const theme = useWorkbenchTheme()
  const startDirectory = app?.kind === 'terminal' ? app.directory : undefined
  const hostRef = useRef<HTMLDivElement>(null)
  const scrollTrackRef = useRef<HTMLDivElement>(null)
  const scrollThumbRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const [renderError, setRenderError] = useState<string | null>(null)
  const [rendererAttempt, setRendererAttempt] = useState(0)
  const autoRecoveryRef = useRef(0)
  const [runtime] = useState(() => getLocalTerminalRuntime(paneId, startDirectory))
  const runtimeState = useSyncExternalStore(
    runtime.subscribe,
    runtime.getSnapshot,
    runtime.getSnapshot,
  )
  const { status, exitCode, shellName, error, cwd, generation } = runtimeState

  useEffect(() => {
    // If boot-time provisioning for an inactive workspace failed transiently,
    // becoming the visible workspace is the natural place to retry it.
    if (!pageActive) return
    if (runtime.getSnapshot().status === 'failed') runtime.restart()
    else runtime.ensureStarted()
  }, [pageActive, runtime])

  // A workspace that becomes visible shortly after an app/plugin reload can
  // initially lose the race against the Host route becoming ready. Retry a
  // small, bounded number of times while it stays active; persistent backend
  // errors still settle on the manual retry state.
  useEffect(() => {
    autoRecoveryRef.current = 0
  }, [pageActive, paneId])

  useEffect(() => {
    if (!pageActive || status !== 'failed' || autoRecoveryRef.current >= 3) return
    const timer = window.setTimeout(() => {
      autoRecoveryRef.current += 1
      runtime.restart()
    }, 5000)
    return () => window.clearTimeout(timer)
  }, [pageActive, runtime, status])

  useEffect(() => {
    if (!cwd || app?.kind !== 'terminal') return
    dispatch({ type: 'setTerminalCwd', paneId, cwd })
  }, [app?.kind, cwd, dispatch, paneId])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let terminal: Terminal | null = null
    let owner: HTMLDivElement | null = null
    let fitAddon: FitAddon | null = null
    let inputSubscription: { dispose(): void } | undefined
    let unsubscribeRuntime: (() => void) | undefined
    let resizeSubscription: { dispose(): void } | undefined
    let scrollSubscription: { dispose(): void } | undefined
    let resizeObserver: ResizeObserver | undefined
    let scrollbarObserver: ResizeObserver | undefined
    let scrollbarTimer = 0
    let fitFrame = 0
    let fitRetryTimer = 0
    let needsFullRepaint = false

    const viewKey = terminalViewKey(theme, terminalSettings, generation)
    const canReuse = runtime.claimView(viewKey)
    const parked = canReuse ? parkedTerminalViews.get(paneId) : undefined
    if (parked) parkedTerminalViews.delete(paneId)

    const scrollTrack = scrollTrackRef.current
    const scrollThumb = scrollThumbRef.current

    const updateScrollbar = () => {
      if (!scrollTrack || !scrollThumb) return
      const activeTerminal = terminal
      if (!activeTerminal) {
        scrollTrack.hidden = true
        return
      }
      let scrollback = 0
      let viewportY = 0
      try {
        scrollback = activeTerminal.getScrollbackLength()
        viewportY = activeTerminal.getViewportY()
      } catch {
        scrollTrack.hidden = true
        return
      }
      if (scrollback <= 0) {
        scrollTrack.hidden = true
        return
      }
      // Hidden elements report clientHeight 0; reveal before measuring so a
      // terminal that gains scrollback later can leave the hidden state.
      scrollTrack.hidden = false
      const rows = Math.max(1, activeTerminal.rows)
      const total = scrollback + rows
      const trackHeight = scrollTrack.clientHeight
      if (trackHeight <= 0) return
      const thumbHeight = Math.max(24, Math.min(trackHeight, (rows / total) * trackHeight))
      const maxTop = Math.max(0, trackHeight - thumbHeight)
      const offset = Math.max(0, Math.min(scrollback, scrollback - viewportY))
      const top = scrollback > 0 ? (offset / scrollback) * maxTop : 0
      scrollThumb.style.height = `${thumbHeight}px`
      scrollThumb.style.transform = `translateY(${top}px)`
      scrollTrack.style.setProperty('--aws-terminal-thumb-max', `${maxTop}px`)
      scrollTrack.dataset.scrollback = String(scrollback)
      scrollTrack.dataset.viewportY = String(Math.round(viewportY))
      scrollTrack.setAttribute('aria-valuemax', String(scrollback))
      scrollTrack.setAttribute('aria-valuenow', String(Math.round(offset)))
      scrollTrack.setAttribute(
        'aria-valuetext',
        `${Math.round(offset)} / ${scrollback} 行`,
      )
    }

    const scrollFromPointer = (clientY: number, grabOffset: number) => {
      const activeTerminal = terminal
      if (!activeTerminal || !scrollTrack || !scrollThumb) return
      const trackHeight = scrollTrack.clientHeight
      const thumbHeight = scrollThumb.getBoundingClientRect().height
      const maxTop = Math.max(0, trackHeight - thumbHeight)
      const top = Math.max(0, Math.min(maxTop, clientY - scrollTrack.getBoundingClientRect().top - grabOffset))
      const ratio = maxTop > 0 ? top / maxTop : 0
      const scrollback = activeTerminal.getScrollbackLength()
      activeTerminal.scrollToLine(Math.round(scrollback * (1 - ratio)))
      updateScrollbar()
    }

    const onScrollPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !scrollTrack || !scrollThumb || !terminal) return
      if (scrollTrack.hidden) return
      event.preventDefault()
      event.stopPropagation()
      const thumbRect = scrollThumb.getBoundingClientRect()
      const clickedThumb = event.clientY >= thumbRect.top && event.clientY <= thumbRect.bottom
      const grabOffset = clickedThumb ? event.clientY - thumbRect.top : thumbRect.height / 2
      if (!clickedThumb) scrollFromPointer(event.clientY, grabOffset)
      const pointerId = event.pointerId
      try {
        scrollTrack.setPointerCapture(pointerId)
      } catch {
        // capture is an enhancement; pointer move still works while inside
      }
      const move = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId === pointerId) scrollFromPointer(moveEvent.clientY, grabOffset)
      }
      const finish = () => {
        scrollTrack.removeEventListener('pointermove', move)
        scrollTrack.removeEventListener('pointerup', finish)
        scrollTrack.removeEventListener('pointercancel', finish)
        try {
          scrollTrack.releasePointerCapture(pointerId)
        } catch {
          // already released
        }
      }
      scrollTrack.addEventListener('pointermove', move)
      scrollTrack.addEventListener('pointerup', finish)
      scrollTrack.addEventListener('pointercancel', finish)
    }

    scrollTrack?.addEventListener('pointerdown', onScrollPointerDown)
    setRenderError(null)
    if (scrollTrack) scrollTrack.hidden = true

    const fitNow = () => {
      if (disposed) return
      try {
        fitAddon?.fit()
      } catch {
        // The host can briefly have zero size while a panel is hidden.
      }
      // FitAddon ignores fits for ~50ms after a resize. A visible initial mount
      // can hit that guard, so re-check once after it has settled.
      clearTimeout(fitRetryTimer)
      fitRetryTimer = window.setTimeout(() => {
        if (disposed) return
        try {
          fitAddon?.fit()
        } catch {
          // the pane was hidden or disposed in between
        }
      }, 70)
      if (needsFullRepaint && terminal?.renderer && terminal.wasmTerm) {
        needsFullRepaint = false
        terminal.renderer.clear()
        terminal.renderer.render(
          terminal.wasmTerm,
          true,
          terminal.getViewportY(),
          terminal,
        )
      }
    }

    const scheduleFit = () => {
      cancelAnimationFrame(fitFrame)
      fitFrame = requestAnimationFrame(fitNow)
    }

    const attachDom = (activeTerminal: Terminal) => {
      terminalRef.current = activeTerminal
      runtime.resize(Math.max(2, activeTerminal.cols || 80), Math.max(1, activeTerminal.rows || 24))
      resizeSubscription = activeTerminal.onResize(({ cols, rows }) => {
        runtime.resize(cols, rows)
        requestAnimationFrame(updateScrollbar)
      })
      scrollSubscription = activeTerminal.onScroll(updateScrollbar)
      // ghostty-web's internal render loop does not emit onRender, so keep
      // the DOM scrollbar synchronized with scrollback changes on a light
      // interval. onScroll handles immediate wheel/thumb feedback.
      scrollbarTimer = window.setInterval(updateScrollbar, 120)
      updateScrollbar()
      resizeObserver = new ResizeObserver(scheduleFit)
      resizeObserver.observe(owner as HTMLDivElement)
      if (typeof ResizeObserver !== 'undefined' && scrollTrack) {
        scrollbarObserver = new ResizeObserver(updateScrollbar)
        scrollbarObserver.observe(scrollTrack)
      }
      if (typeof document !== 'undefined' && document.fonts) {
        const remeasure = () => {
          if (disposed || !terminal) return
          try {
            const options = terminal.options as any
            options.fontFamily = 'monospace'
            options.fontFamily = terminalFontFamilyValue(terminalSettings.fontFamily)
            scheduleFit()
          } catch {
            // A disposed terminal or a library without mutable options.
          }
        }
        void document.fonts.ready.then(remeasure).catch(() => undefined)
      }
      scheduleFit()
      activeTerminal.focus()
    }

    if (parked) {
      // Rewake the exact live engine: the same canvas, scrollback, cursor,
      // alternate-screen state and running shell. Only React chrome remounted.
      terminal = parked.terminal
      owner = parked.owner
      fitAddon = parked.fitAddon
      inputSubscription = parked.inputSubscription
      unsubscribeRuntime = parked.unsubscribeRuntime
      needsFullRepaint = true
      try {
        const options = terminal.options as any
        options.cursorBlink = terminalSettings.cursorBlink
        options.fontSize = terminalSettings.fontSize
        options.fontFamily = terminalFontFamilyValue(terminalSettings.fontFamily)
      } catch {
        // Older/library-terminated option proxies fall back to fresh replay.
      }
      // A rebuilt owner frame receives the original interactive node again.
      host.replaceChildren(owner)
      try {
        fitAddon.fit()
      } catch {
        // A layout tick will refit through ResizeObserver below.
      }
      attachDom(terminal)
    } else {
      owner = document.createElement('div')
      owner.className = 'terminal-host'
      owner.dataset.testid = 'ghostty-terminal'
      owner.dataset.workbenchKeyboardPassthrough = 'true'
      host.replaceChildren(owner)
      void getGhostty()
        .then((ghostty: Ghostty) => {
          if (disposed || !owner) return
          terminal = new Terminal({
            ghostty,
            cols: 80,
            rows: 24,
            cursorBlink: terminalSettings.cursorBlink,
            fontSize: terminalSettings.fontSize,
            fontFamily: terminalFontFamilyValue(terminalSettings.fontFamily),
            scrollback: terminalSettings.scrollback,
            allowTransparency: false,
            theme: terminalThemeFor(owner),
          })
          fitAddon = new FitAddon()
          terminal.loadAddon(fitAddon)
          terminal.open(owner)
          fitAddon.fit()

          // First mount builds the screen from the raw byte cache. Normal
          // collapse/idle hibernation instead parks and restores the live
          // engine above, which also reproduces dynamic line-editor redraws.
          const cached = runtime.getChunks()
          for (const chunk of cached) terminal.write(decodeTerminalChunk(chunk))
          unsubscribeRuntime = runtime.subscribeData((chunk) => {
            // Deliberately independent of this React effect's `disposed` flag:
            // while parked, output must keep updating the live Ghostty model so
            // returning to the pane shows everything that ran meanwhile.
            if (!runtime.isDisposed()) terminal?.write(decodeTerminalChunk(chunk))
          })
          inputSubscription = terminal.onData((data) => runtime.queueWrite(data))
          attachDom(terminal)
        })
        .catch((caught) => {
          if (!disposed) setRenderError(messageOf(caught))
        })
    }

    return () => {
      disposed = true
      clearTimeout(fitRetryTimer)
      clearInterval(scrollbarTimer)
      cancelAnimationFrame(fitFrame)
      resizeObserver?.disconnect()
      scrollbarObserver?.disconnect()
      scrollTrack?.removeEventListener('pointerdown', onScrollPointerDown)
      resizeSubscription?.dispose()
      scrollSubscription?.dispose()
      needsFullRepaint = false
      scrollbarObserver = undefined
      resizeObserver = undefined
      terminalRef.current = null

      if (
        runtime.isDisposed()
        || !terminal
        || !owner
        || !fitAddon
        || !inputSubscription
        || !unsubscribeRuntime
      ) {
        unsubscribeRuntime?.()
        inputSubscription?.dispose()
        try {
          terminal?.dispose()
        } catch {
          // already disposed
        }
        owner?.remove()
        return
      }

      const parkedView: ParkedTerminalView = {
        key: viewKey,
        terminal,
        owner,
        fitAddon,
        inputSubscription,
        unsubscribeRuntime,
        dispose: () => {
          if (parkedTerminalViews.get(paneId) === parkedView) parkedTerminalViews.delete(paneId)
          unsubscribeRuntime?.()
          inputSubscription?.dispose()
          try {
            terminal?.dispose()
          } catch {
            // already disposed
          }
          owner?.remove()
        },
      }
      parkedTerminalViews.set(paneId, parkedView)
      runtime.parkView(viewKey, parkedView.dispose)
      // Keep the live canvas connected for renderer fidelity while leaving the
      // workbench layout and accessibility tree completely.
      getTerminalParkingLot().append(owner)
    }
  }, [
    runtime,
    generation,
    theme,
    terminalSettings.cursorBlink,
    terminalSettings.fontFamily,
    terminalSettings.fontSize,
    terminalSettings.scrollback,
    rendererAttempt,
    paneId,
  ])

  const displayError = renderError ?? error
  const displayStatus = renderError && status !== 'running' ? 'failed' : status
  const statusText =
    displayStatus === 'running'
      ? '运行中'
      : displayStatus === 'starting'
        ? '正在启动'
        : displayStatus === 'exited'
          ? `已退出 · ${exitCode ?? '未知'}`
          : '启动失败'
  const retry = () => {
    setRenderError(null)
    if (status === 'exited' || status === 'failed') {
      runtime.restart()
    } else {
      setRendererAttempt((value) => value + 1)
    }
  }

  return (
    <div
      className="terminal-pane"
      data-testid="terminal-pane"
      data-terminal-app-id={appId}
      data-terminal-status={displayStatus}
      data-workbench-keyboard-passthrough="true"
    >
      <div ref={hostRef} className="terminal-host-frame" />
      <div
        ref={scrollTrackRef}
        className="terminal-scrollbar"
        role="scrollbar"
        aria-label="终端滚动条"
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={0}
        aria-valuenow={0}
        tabIndex={0}
        hidden
        data-testid="terminal-scrollbar"
        onKeyDown={(event) => {
          const activeTerminal = terminalRef.current
          if (!activeTerminal) return
          if (event.key === 'ArrowUp') activeTerminal.scrollLines(-1)
          else if (event.key === 'ArrowDown') activeTerminal.scrollLines(1)
          else if (event.key === 'PageUp') activeTerminal.scrollLines(-activeTerminal.rows)
          else if (event.key === 'PageDown') activeTerminal.scrollLines(activeTerminal.rows)
          else if (event.key === 'Home') activeTerminal.scrollToTop()
          else if (event.key === 'End') activeTerminal.scrollToBottom()
          else return
          event.preventDefault()
        }}
      >
        <div ref={scrollThumbRef} className="terminal-scrollbar-thumb" />
      </div>
      {displayStatus === 'starting' && (
        <div className="terminal-overlay" role="status">
          <LoaderCircle size={17} className="spin" aria-hidden="true" />
          <span>正在启动 Ghostty 终端…</span>
        </div>
      )}
      {displayStatus === 'failed' && (
        <div className="terminal-overlay terminal-overlay-error" role="alert">
          <AlertTriangle size={22} aria-hidden="true" />
          <strong>终端启动失败</strong>
          <p>{displayError}</p>
          <button type="button" className="primary-button" onClick={retry}>
            <RotateCcw size={13} /> 重试启动
          </button>
        </div>
      )}
      <div className="terminal-statusbar">
        <span className="terminal-engine">Ghostty VT · WASM</span>
        <span className={`terminal-status-text status-${displayStatus}`}>{statusText}</span>
        <span className="terminal-spacer" />
        {shellName && (
          <span className="terminal-shell" title={shellName}>
            {baseName(shellName)}
          </span>
        )}
        {(displayStatus === 'exited' || displayStatus === 'failed') && (
          <button
            className="terminal-restart-button"
            type="button"
            onClick={retry}
            title="重启终端"
          >
            <RotateCcw size={11} aria-hidden="true" /> 重启
          </button>
        )}
      </div>
    </div>
  )
})
