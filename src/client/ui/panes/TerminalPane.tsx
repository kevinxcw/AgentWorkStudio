import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { AlertTriangle, LoaderCircle, RotateCcw } from 'lucide-react'
import { baseName } from '../state/workbench'
import {
  useWorkbench,
  useWorkbenchState,
  useWorkbenchTheme,
} from '../components/WorkbenchContext'
import {
  terminalFontFamilyValue,
} from '../../../shared/workbenchSettings'
import {
  decodeTerminalChunk,
  getLocalTerminalRuntime,
} from '../runtime/localTerminalRuntime'
import { usePaneEditFocus } from '../runtime/usePaneEditFocus'
import type { TerminalTab } from '../../../shared/types'
import {
  loadSystemTerminalTheme,
  mergeTerminalTheme,
  terminalThemeFor,
  WorkbenchTerminalTheme,
  workbenchThemeIsDark,
} from './terminalTheme'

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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

interface ParkedTerminalView {
  key: string
  terminal: Terminal
  owner: HTMLDivElement
  fitAddon: FitAddon
  theme: WorkbenchTerminalTheme
  inputSubscription: { dispose(): void }
  unsubscribeRuntime: () => void
  dispose: () => void
}

const parkedTerminalViews = new Map<string, ParkedTerminalView>()
let terminalParkingLot: HTMLDivElement | null = null

/**
 * Keep parked xterm engines connected to the document in an inert, invisible
 * 1px lot outside the workbench instead. The pane body is still genuinely
 * unmounted and the layout tree never measures the lot.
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

function terminalViewKey(generation: number): string {
  // xterm applies palette/font/scrollback changes in place on the live engine.
  // Only a restart of the underlying shell requires a fresh renderer.
  return String(generation)
}

export const TerminalPane = memo(function TerminalPane({
  tab,
  pageId,
  paneId,
}: {
  tab: TerminalTab
  pageId: string
  paneId: string
}) {
  const { dispatch } = useWorkbench()
  const pageActive = useWorkbenchState((state) => state.activePageId === pageId)
  const terminalSettings = useWorkbenchState((state) => state.settings.terminal)
  const theme = useWorkbenchTheme()
  const startDirectory = tab.directory
  const hostRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const [renderError, setRenderError] = useState<string | null>(null)
  const [rendererAttempt, setRendererAttempt] = useState(0)
  const autoRecoveryRef = useRef(0)
  const [runtime] = useState(() => getLocalTerminalRuntime(tab.id, startDirectory))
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
  }, [pageActive, tab.id])

  useEffect(() => {
    if (!pageActive || status !== 'failed' || autoRecoveryRef.current >= 3) return
    const timer = window.setTimeout(() => {
      autoRecoveryRef.current += 1
      runtime.restart()
    }, 5000)
    return () => window.clearTimeout(timer)
  }, [pageActive, runtime, status])

  useEffect(() => {
    if (!cwd || tab.kind !== 'terminal') return
    dispatch({ type: 'setTerminalCwd', tabId: tab.id, cwd })
  }, [cwd, dispatch, tab.id, tab.kind])

  useEffect(() => {
    if (status !== 'exited') return
    dispatch({ type: 'closeTerminalTab', paneId, tabId: tab.id })
  }, [dispatch, paneId, status, tab.id])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let terminal: Terminal | null = null
    let owner: HTMLDivElement | null = null
    let fitAddon: FitAddon | null = null
    let themeController: WorkbenchTerminalTheme | null = null
    let inputSubscription: { dispose(): void } | undefined
    let unsubscribeRuntime: (() => void) | undefined
    let resizeSubscription: { dispose(): void } | undefined
    let resizeObserver: ResizeObserver | undefined
    let fitFrame = 0
    let fitRetryTimer = 0

    const viewKey = terminalViewKey(generation)
    const canReuse = runtime.claimView(viewKey)
    const parked = canReuse ? parkedTerminalViews.get(tab.id) : undefined
    if (parked) parkedTerminalViews.delete(tab.id)

    const applyTheme = () => {
      if (!terminal || !themeController || !owner) return
      const fallback = terminalThemeFor(host)
      const apply = (next: ReturnType<typeof terminalThemeFor>) => {
        themeController?.update(next)
        host.style.backgroundColor = next.background ?? ''
        if (owner) owner.style.backgroundColor = next.background ?? ''
      }
      apply(fallback)
      void loadSystemTerminalTheme(workbenchThemeIsDark(theme)).then((local) => {
        if (disposed) return
        apply(mergeTerminalTheme(fallback, local))
      })
    }

    const applyOptions = () => {
      if (!terminal) return
      try {
        terminal.options.cursorBlink = terminalSettings.cursorBlink
        terminal.options.fontSize = terminalSettings.fontSize
        terminal.options.fontFamily = terminalFontFamilyValue(terminalSettings.fontFamily)
        terminal.options.scrollback = terminalSettings.scrollback
      } catch {
        // A disposed terminal can reject option updates during teardown.
      }
    }

    const fitNow = () => {
      if (disposed || !terminal || !fitAddon || !owner) return
      const width = host.clientWidth
      const height = host.clientHeight
      if (width === 0 || height === 0) return
      // FitAddon reads the computed height/width of xterm's parent element.
      // Give the extra frame wrapper an explicit pixel box first so that a
      // percentage height in the flex column can never collapse to the
      // terminal's initial 80x24 content height.
      owner.style.width = `${width}px`
      owner.style.height = `${height}px`
      try {
        fitAddon.fit()
      } catch {
        // The pane can briefly have zero size while hidden.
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
      })
      resizeObserver = new ResizeObserver(scheduleFit)
      resizeObserver.observe(host)
      if (typeof document !== 'undefined' && document.fonts) {
        const remeasure = () => {
          if (disposed || !terminal) return
          try {
            const options = terminal.options
            options.fontFamily = 'monospace'
            options.fontFamily = terminalFontFamilyValue(terminalSettings.fontFamily)
          } catch {
            // A disposed terminal can reject option updates.
          }
          scheduleFit()
        }
        void document.fonts.ready.then(remeasure).catch(() => undefined)
      }
      scheduleFit()
      // xterm can finish its first font/render measurement just after the
      // initial animation frame. Re-run one bounded fit so a freshly opened
      // pane never keeps the 80x24 constructor grid until a manual resize.
      window.clearTimeout(fitRetryTimer)
      fitRetryTimer = window.setTimeout(scheduleFit, 120)
      activeTerminal.focus()
    }

    if (parked) {
      // Rewake the exact live engine: the same buffer, scrollback, cursor,
      // alternate-screen state and running shell. Only React chrome remounted.
      terminal = parked.terminal
      owner = parked.owner
      fitAddon = parked.fitAddon
      themeController = parked.theme
      inputSubscription = parked.inputSubscription
      unsubscribeRuntime = parked.unsubscribeRuntime
      host.replaceChildren(owner)
      applyOptions()
      applyTheme()
      attachDom(terminal)
      terminal.refresh(0, Math.max(0, terminal.rows - 1))
    } else {
      owner = document.createElement('div')
      owner.className = 'terminal-host'
      owner.dataset.testid = 'terminal-xterm'
      owner.dataset.workbenchKeyboardPassthrough = 'true'
      host.replaceChildren(owner)
      const initialTheme = terminalThemeFor(host)
      try {
        terminal = new Terminal({
          cols: 80,
          rows: 24,
          cursorBlink: terminalSettings.cursorBlink,
          fontSize: terminalSettings.fontSize,
          fontFamily: terminalFontFamilyValue(terminalSettings.fontFamily),
          scrollback: terminalSettings.scrollback,
          allowTransparency: false,
          theme: initialTheme,
        })
      } catch (caught) {
        setRenderError(messageOf(caught))
        return
      }
      fitAddon = new FitAddon()
      terminal.loadAddon(fitAddon)
      terminal.open(owner)
      terminal.textarea?.setAttribute('aria-label', '终端输入')
      themeController = new WorkbenchTerminalTheme(terminal)
      terminalRef.current = terminal

      // First mount builds the screen from the raw byte cache. Normal
      // collapse/idle hibernation instead parks and restores the live engine.
      const cached = runtime.getChunks()
      for (const chunk of cached) terminal.write(decodeTerminalChunk(chunk))
      unsubscribeRuntime = runtime.subscribeData((chunk) => {
        // Deliberately independent of this React effect's `disposed` flag:
        // while parked, output must keep updating the live terminal so
        // returning to the pane shows everything that ran meanwhile.
        if (!runtime.isDisposed()) terminal?.write(decodeTerminalChunk(chunk))
      })
      inputSubscription = terminal.onData((data) => runtime.queueWrite(data))
      applyTheme()
      attachDom(terminal)
    }

    return () => {
      disposed = true
      cancelAnimationFrame(fitFrame)
      window.clearTimeout(fitRetryTimer)
      resizeObserver?.disconnect()
      resizeSubscription?.dispose()
      resizeObserver = undefined
      terminalRef.current = null

      if (
        runtime.isDisposed()
        || !terminal
        || !owner
        || !fitAddon
        || !themeController
        || !inputSubscription
        || !unsubscribeRuntime
      ) {
        unsubscribeRuntime?.()
        inputSubscription?.dispose()
        themeController?.dispose()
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
        theme: themeController,
        inputSubscription,
        unsubscribeRuntime,
        dispose: () => {
          if (parkedTerminalViews.get(tab.id) === parkedView) parkedTerminalViews.delete(tab.id)
          unsubscribeRuntime?.()
          inputSubscription?.dispose()
          themeController?.dispose()
          try {
            terminal?.dispose()
          } catch {
            // already disposed
          }
          owner?.remove()
        },
      }
      parkedTerminalViews.set(tab.id, parkedView)
      runtime.parkView(viewKey, parkedView.dispose)
      // Keep the live engine connected for renderer fidelity while leaving the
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
    tab.id,
  ])

  const displayError = renderError ?? error
  const displayStatus = renderError && status !== 'running' ? 'failed' : status
  usePaneEditFocus(paneId, () => {
    const terminal = terminalRef.current
    const host = hostRef.current
    if (!terminal || !host) return false
    terminal.focus()
    return host.contains(document.activeElement)
  })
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
      data-terminal-app-id={tab.id}
      data-terminal-page-id={tab.id}
      data-terminal-status={displayStatus}
      data-workbench-keyboard-passthrough="true"
    >
      <div ref={hostRef} className="terminal-host-frame" />
      {displayStatus === 'starting' && (
        <div className="terminal-overlay" role="status">
          <LoaderCircle size={17} className="spin" aria-hidden="true" />
          <span>正在启动终端…</span>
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
        <span className="terminal-engine">内嵌终端 · xterm.js</span>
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
