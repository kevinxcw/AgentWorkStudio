import { memo, useEffect, useRef, useState } from 'react'
import { FitAddon, Ghostty, Terminal } from 'ghostty-web'
import ghosttyWasmUrl from '../../assets/ghostty-vt.wasm?url'
import { AlertTriangle, LoaderCircle, RotateCcw } from 'lucide-react'
import { baseName } from '../state/workbench'
import {
  useWorkbench,
  useWorkbenchState,
  useWorkbenchTheme,
} from '../components/WorkbenchContext'
import { workbenchApi } from '../../api'
import { terminalThemeFor } from './terminalTheme'

let ghosttyPromise: Promise<Ghostty> | null = null

/**
 * Prefer an installed Nerd Font Mono for stable single-cell Powerline and
 * icon glyphs, then let the browser's font fallback cover CJK and emoji.
 * JetBrainsMonoNL is the no-ligature variant shipped by the Nerd Fonts
 * installer; including both spellings keeps the workbench portable.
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

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const TerminalPane = memo(function TerminalPane({ appId, paneId }: { appId: string; paneId: string }) {
  const { dispatch } = useWorkbench()
  const app = useWorkbenchState((state) => state.apps[appId])
  const theme = useWorkbenchTheme()
  const startDirectory = app?.kind === 'terminal' ? app.directory : undefined
  const hostRef = useRef<HTMLDivElement>(null)
  const scrollTrackRef = useRef<HTMLDivElement>(null)
  const scrollThumbRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState<'starting' | 'running' | 'exited' | 'failed'>('starting')
  const [exitCode, setExitCode] = useState<number | null>(null)
  const [shellName, setShellName] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let terminal: Terminal | null = null
    let fitAddon: FitAddon | null = null
    let dataSubscription: { dispose(): void } | undefined
    let resizeSubscription: { dispose(): void } | undefined
    let scrollSubscription: { dispose(): void } | undefined
    let resizeObserver: ResizeObserver | undefined
    let scrollbarObserver: ResizeObserver | undefined
    let scrollbarTimer = 0
    let fitFrame = 0
    let fitRetryTimer = 0
    let pollTimer = 0
    let startRetryTimer = 0
    let cursor = 0
    let reportedCwd = ''
    let writeChain: Promise<unknown> = Promise.resolve()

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

    const reportCwd = (cwd: string | undefined) => {
      if (!cwd || !cwd.startsWith('/') || cwd === reportedCwd) return
      reportedCwd = cwd
      dispatch({ type: 'setTerminalCwd', paneId, cwd })
    }

    setStatus('starting')
    setExitCode(null)
    setError(null)
    host.replaceChildren()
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
    }

    const scheduleFit = () => {
      cancelAnimationFrame(fitFrame)
      fitFrame = requestAnimationFrame(fitNow)
    }

    const queueWrite = (data: string) => {
      writeChain = writeChain
        .then(() => workbenchApi.ptyWrite(paneId, data))
        .catch(() => undefined)
    }

    const poll = async () => {
      if (disposed) return
      try {
        const result = await workbenchApi.ptyRead(paneId, cursor)
        if (disposed) return
        cursor = result.next
        reportCwd(result.cwd)
        for (const chunk of result.chunks) terminal?.write(decodeBase64(chunk.data))
        if (result.exited) {
          setExitCode(result.code)
          setStatus('exited')
          if (terminal) {
            terminal.write(`\r\n\x1b[38;5;244m[进程已退出，退出码 ${result.code ?? '未知'}]\x1b[0m\r\n`)
          }
          return
        }
        pollTimer = window.setTimeout(() => void poll(), 80)
      } catch (caught) {
        if (!disposed) {
          setError(messageOf(caught))
          setStatus('failed')
        }
      }
    }

    void (async () => {
      try {
        const ghostty = await getGhostty()
        if (disposed) return
        terminal = new Terminal({
          ghostty,
          cols: 80,
          rows: 24,
          cursorBlink: true,
          fontSize: TERMINAL_FONT_SIZE,
          fontFamily: TERMINAL_FONT_FAMILY,
          scrollback: 8000,
          allowTransparency: false,
          theme: terminalThemeFor(host),
        })
        terminalRef.current = terminal
        fitAddon = new FitAddon()
        terminal.loadAddon(fitAddon)
        terminal.open(host)
        fitAddon.fit()

        const cols = Math.max(2, terminal.cols || 80)
        const rows = Math.max(1, terminal.rows || 24)
        const started = await workbenchApi.ptyStart({
          key: paneId,
          cols,
          rows,
          ...(startDirectory ? { cwd: startDirectory } : {}),
        })
        if (disposed) return
        dispatch({ type: 'setTerminalCwd', paneId, cwd: started.cwd })
        setShellName(started.shell)
        setStatus('running')

        dataSubscription = terminal.onData((data) => queueWrite(data))
        resizeSubscription = terminal.onResize(({ cols: newCols, rows: newRows }) => {
          void workbenchApi.ptyResize(paneId, newCols, newRows).catch(() => undefined)
          requestAnimationFrame(updateScrollbar)
        })
        scrollSubscription = terminal.onScroll(updateScrollbar)
        // ghostty-web's internal render loop does not emit onRender, so keep
        // the DOM scrollbar synchronized with scrollback changes on a light
        // interval. onScroll handles immediate wheel/thumb feedback.
        scrollbarTimer = window.setInterval(updateScrollbar, 120)
        updateScrollbar()
        resizeObserver = new ResizeObserver(scheduleFit)
        resizeObserver.observe(host)
        if (typeof ResizeObserver !== 'undefined' && scrollTrack) {
          scrollbarObserver = new ResizeObserver(updateScrollbar)
          scrollbarObserver.observe(scrollTrack)
        }
        // Canvas metrics are measured before local fonts necessarily finish
        // activating. Reconfigure once fonts are ready, then refit the PTY.
        if (typeof document !== 'undefined' && document.fonts) {
          const remeasure = () => {
            if (disposed || !terminal) return
            try {
              const options = terminal.options as any
              options.fontFamily = 'monospace'
              options.fontFamily = TERMINAL_FONT_FAMILY
              scheduleFit()
            } catch {
              // A disposed terminal or a library without mutable options.
            }
          }
          void document.fonts.ready.then(remeasure).catch(() => undefined)
        }
        scheduleFit()
        terminal.focus()
        void poll()
      } catch (caught) {
        if (disposed) return
        const message = messageOf(caught)
        setError(message)
        // A bundle can finish loading its Client half before its Host route is
        // ready (especially when a local plugin is re-enabled). Keep the
        // "starting" state through a short exponential backoff instead of
        // making the user discover the manual retry button.
        if (attempt < 8) {
          startRetryTimer = window.setTimeout(() => {
            if (!disposed) setAttempt((value) => value + 1)
          }, Math.min(2000, 250 * 2 ** attempt))
          return
        }
        setStatus('failed')
      }
    })()

    return () => {
      disposed = true
      clearTimeout(pollTimer)
      clearTimeout(fitRetryTimer)
      clearTimeout(startRetryTimer)
      clearInterval(scrollbarTimer)
      cancelAnimationFrame(fitFrame)
      resizeObserver?.disconnect()
      scrollbarObserver?.disconnect()
      scrollTrack?.removeEventListener('pointerdown', onScrollPointerDown)
      dataSubscription?.dispose()
      resizeSubscription?.dispose()
      scrollSubscription?.dispose()
      terminalRef.current = null
      try {
        terminal?.dispose()
      } catch {
        // already disposed
      }
      host.replaceChildren()
    }
  }, [attempt, dispatch, paneId, startDirectory, theme])

  const statusText =
    status === 'running'
      ? '运行中'
      : status === 'starting'
        ? '正在启动'
        : status === 'exited'
          ? `已退出 · ${exitCode ?? '未知'}`
          : '启动失败'

  return (
    <div className="terminal-pane" data-testid="terminal-pane" data-terminal-app-id={appId} data-terminal-status={status}>
      <div ref={hostRef} className="terminal-host" data-testid="ghostty-terminal" />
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
      {status === 'starting' && (
        <div className="terminal-overlay" role="status">
          <LoaderCircle size={17} className="spin" aria-hidden="true" />
          <span>正在启动 Ghostty 终端…</span>
        </div>
      )}
      {status === 'failed' && (
        <div className="terminal-overlay terminal-overlay-error" role="alert">
          <AlertTriangle size={22} aria-hidden="true" />
          <strong>终端启动失败</strong>
          <p>{error}</p>
          <button type="button" className="primary-button" onClick={() => setAttempt((value) => value + 1)}>
            <RotateCcw size={13} /> 重试启动
          </button>
        </div>
      )}
      <div className="terminal-statusbar">
        <span className="terminal-engine">Ghostty VT · WASM</span>
        <span className={`terminal-status-text status-${status}`}>{statusText}</span>
        <span className="terminal-spacer" />
        {shellName && (
          <span className="terminal-shell" title={shellName}>
            {baseName(shellName)}
          </span>
        )}
        {(status === 'exited' || status === 'failed') && (
          <button
            className="terminal-restart-button"
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
            title="重启终端"
          >
            <RotateCcw size={11} aria-hidden="true" /> 重启
          </button>
        )}
      </div>
    </div>
  )
})
