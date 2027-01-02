import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { AlertTriangle, LoaderCircle, RotateCcw } from 'lucide-react'
import type { TerminalTab } from '../../../shared/types'
import {
  useWorkbench,
  useWorkbenchState,
  useWorkbenchTheme,
} from '../components/WorkbenchContext'
import { terminalFontFamilyValue } from '../../../shared/workbenchSettings'
import { usePaneEditFocus } from '../runtime/usePaneEditFocus'
import {
  loadSystemTerminalTheme,
  mergeTerminalTheme,
  terminalThemeFor,
  WorkbenchTerminalTheme,
  workbenchThemeIsDark,
} from './terminalTheme'

interface DshTerminalViewLike {
  state: {
    getSnapshot(): DshTerminalState
    subscribe(listener: () => void): () => void
  }
  mount(): () => void
  refresh(): Promise<void>
  connect(): void
  write(data: string, typed?: boolean): void
  resize(cols: number, rows: number): void
  acknowledge(revision: number): void
}

interface DshTerminalState {
  phase: 'idle' | 'loading' | 'creating' | 'connecting' | 'connected' | 'disconnected' | 'closing' | 'closed' | 'failed'
  environment?: { maxCols: number; maxRows: number; scrollback: number }
  info?: {
    id: string
    cols: number
    rows: number
    state: 'running' | 'exited' | 'failed'
    exitCode?: number | null
    origin?: 'agent' | 'user'
    control?: 'agent' | 'user'
    title?: string
  }
  title?: string
  writable: boolean
  render?: {
    revision: number
    frame:
      | { type: 'snapshot'; info: { cols: number; rows: number }; screen: string }
      | { type: 'output'; data: string }
  }
  error?: string
  issue?: 'missingTerminal' | 'inputFull' | 'attachmentEnded' | 'invalidOutput' | 'terminalLimit'
}

const TYPED_INPUT_WINDOW_MS = 250
const INPUT_GESTURES = ['keydown', 'beforeinput', 'paste', 'compositionend', 'drop', 'mousedown', 'touchstart'] as const
const FOCUS_REPORTS = new Set(['\x1b[I', '\x1b[O'])

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * A Workbench window over DSH's own persistent TerminalView model. It renders
 * the same Host process and bounded screen as the native Sidebar terminal,
 * using the workbench's bundled xterm.js renderer.
 * Closing this window follows the DSH terminal close handler (the process is
 * ended); when its process exits, its workbench page closes automatically.
 */
export const DshTerminalPane = memo(function DshTerminalPane({
  tab,
  paneId,
}: {
  tab: TerminalTab
  paneId: string
}) {
  const { controller } = useWorkbench()
  if (tab.kind !== 'dsh-terminal' || !tab.sessionId) {
    return (
      <div className="placeholder-panel" role="alert">
        <AlertTriangle size={22} aria-hidden="true" />
        <p>DSH 终端窗口缺少会话身份。</p>
      </div>
    )
  }
  const view = controller.getDshTerminalView(tab, tab.id) as DshTerminalViewLike | undefined
  if (!view) {
    return (
      <div className="placeholder-panel" role="status">
        <LoaderCircle size={18} className="spin" aria-hidden="true" />
        <p>正在连接 DSH 持久终端…</p>
      </div>
    )
  }
  return <DshTerminalContent view={view} tab={tab} paneId={paneId} />
})

function DshTerminalContent({
  view,
  tab,
  paneId,
}: {
  view: DshTerminalViewLike
  tab: TerminalTab
  paneId: string
}) {
  const { controller, dispatch } = useWorkbench()
  const theme = useWorkbenchTheme()
  const terminalSettings = useWorkbenchState((state) => state.settings.terminal)
  const hostRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const fitAddonRef = useRef<FitAddon | null>(null)
  const themeControllerRef = useRef<WorkbenchTerminalTheme | null>(null)
  const scheduleFitRef = useRef<() => void>(() => undefined)
  const lastRevisionRef = useRef(0)
  const [terminalReady, setTerminalReady] = useState(0)
  const [terminalError, setTerminalError] = useState<string | null>(null)
  const state = useSyncExternalStore(
    (listener) => view.state.subscribe(listener),
    () => view.state.getSnapshot(),
    () => view.state.getSnapshot(),
  )
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    if (state.info?.state !== 'exited' && state.phase !== 'closed') return
    dispatch({ type: 'closeTerminalTab', paneId, tabId: tab.id })
  }, [dispatch, paneId, state.info?.state, state.phase, tab.id])

  useEffect(() => {
    controller.refreshSidebarBridge()
    return view.mount()
  }, [controller, view])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let terminal: Terminal | null = null
    let fitAddon: FitAddon | null = null
    let fitFrame = 0
    let resizeObserver: ResizeObserver | undefined
    let dataSubscription: { dispose(): void } | undefined
    let titleSubscription: { dispose(): void } | undefined
    let gestureAt = Number.NEGATIVE_INFINITY
    const gesture = (): void => { gestureAt = performance.now() }

    host.replaceChildren()
    setTerminalError(null)
    lastRevisionRef.current = 0
    for (const type of INPUT_GESTURES) {
      host.addEventListener(type, gesture, { capture: true, passive: true })
    }

    const fitNow = () => {
      if (disposed || !terminal || !fitAddon) return
      const hostElement = hostRef.current
      if (!hostElement || hostElement.clientWidth === 0 || hostElement.clientHeight === 0) return
      const live = stateRef.current
      if (!live.writable) return
      let dimensions
      try {
        dimensions = fitAddon.proposeDimensions()
      } catch {
        return
      }
      if (!dimensions) return
      const environment = live.environment
      const cols = Math.max(2, Math.min(dimensions.cols, environment?.maxCols ?? 500))
      const rows = Math.max(1, Math.min(dimensions.rows, environment?.maxRows ?? 300))
      if (terminal.cols !== cols || terminal.rows !== rows) terminal.resize(cols, rows)
      if (cols >= 2 && rows >= 1 && live.info) {
        const info = live.info
        if (info.cols !== cols || info.rows !== rows) view.resize(cols, rows)
      }
    }
    const scheduleFit = () => {
      cancelAnimationFrame(fitFrame)
      fitFrame = requestAnimationFrame(fitNow)
    }
    scheduleFitRef.current = scheduleFit

    const initial = stateRef.current
    terminal = new Terminal({
      cols: 80,
      rows: 24,
      cursorBlink: terminalSettings.cursorBlink,
      fontSize: terminalSettings.fontSize,
      fontFamily: terminalFontFamilyValue(terminalSettings.fontFamily),
      scrollback: terminalSettings.scrollback,
      allowTransparency: false,
      theme: terminalThemeFor(host),
      disableStdin: !initial.writable,
    })
    fitAddon = new FitAddon()
    terminal.loadAddon(fitAddon)
    terminal.open(host)
    terminal.textarea?.setAttribute('aria-label', 'DSH 终端输入')
    themeControllerRef.current = new WorkbenchTerminalTheme(terminal)
    themeControllerRef.current.update(terminalThemeFor(host))
    dataSubscription = terminal.onData((data) => {
      const live = stateRef.current
      if (!live.writable) return
      try {
        view.write(
          data,
          performance.now() - gestureAt < TYPED_INPUT_WINDOW_MS && !FOCUS_REPORTS.has(data),
        )
      } catch (error) {
        setTerminalError(messageOf(error))
      }
    })
    titleSubscription = terminal.onTitleChange((title) => {
      if (!title) return
      // Keep the pane title useful while the DSH title update is in flight.
      host.title = title
    })
    terminalRef.current = terminal
    fitAddonRef.current = fitAddon
    setTerminalReady((value) => value + 1)
    resizeObserver = new ResizeObserver(scheduleFit)
    resizeObserver.observe(host)
    if (typeof document !== 'undefined' && document.fonts) {
      void document.fonts.ready.then(() => {
        if (disposed || !terminal) return
        try {
          const options = terminal.options
          options.fontFamily = 'monospace'
          options.fontFamily = terminalFontFamilyValue(terminalSettings.fontFamily)
        } catch {
          // A disposed terminal can reject option updates.
        }
        scheduleFit()
      }).catch(() => undefined)
    }
    scheduleFit()
    if (host.clientWidth > 0 && host.clientHeight > 0 && initial.writable) {
      requestAnimationFrame(() => {
        if (!disposed) terminal?.focus()
      })
    }

    return () => {
      disposed = true
      cancelAnimationFrame(fitFrame)
      resizeObserver?.disconnect()
      for (const type of INPUT_GESTURES) {
        host.removeEventListener(type, gesture, { capture: true })
      }
      dataSubscription?.dispose()
      titleSubscription?.dispose()
      themeControllerRef.current?.dispose()
      themeControllerRef.current = null
      terminalRef.current = null
      fitAddonRef.current = null
      scheduleFitRef.current = () => undefined
      host.style.backgroundColor = ''
      try {
        terminal?.dispose()
      } catch {
        // already disposed
      }
      host.replaceChildren()
    }
  }, [view])

  useEffect(() => {
    const host = hostRef.current
    const controller = themeControllerRef.current
    if (!host || !controller) return
    let cancelled = false
    const fallback = terminalThemeFor(host)
    const apply = (next: ReturnType<typeof terminalThemeFor>) => {
      if (cancelled) return
      controller.update(next)
      host.style.backgroundColor = next.background ?? ''
    }
    apply(fallback)
    void loadSystemTerminalTheme(workbenchThemeIsDark(theme)).then((local) => {
      apply(mergeTerminalTheme(fallback, local))
    })
    return () => {
      cancelled = true
    }
  }, [theme, terminalReady, view])

  useEffect(() => {
    const terminal = terminalRef.current
    if (!terminal) return
    try {
      terminal.options.cursorBlink = terminalSettings.cursorBlink
      terminal.options.fontSize = terminalSettings.fontSize
      terminal.options.fontFamily = terminalFontFamilyValue(terminalSettings.fontFamily)
      terminal.options.scrollback = terminalSettings.scrollback
    } catch {
      return
    }
    scheduleFitRef.current()
  }, [
    terminalReady,
    terminalSettings.cursorBlink,
    terminalSettings.fontFamily,
    terminalSettings.fontSize,
    terminalSettings.scrollback,
    view,
  ])

  useEffect(() => {
    const terminal = terminalRef.current
    if (!terminal) return
    terminal.options.disableStdin = !state.writable
    if (state.writable) {
      scheduleFitRef.current()
    } else if (state.info) {
      terminal.resize(state.info.cols, state.info.rows)
    }
  }, [state.writable, state.info?.cols, state.info?.rows, terminalReady])

  useEffect(() => {
    const terminal = terminalRef.current
    const render = state.render
    if (!terminal || !render || render.revision <= lastRevisionRef.current) return
    lastRevisionRef.current = render.revision
    if (render.frame.type === 'snapshot') {
      terminal.reset()
      terminal.resize(render.frame.info.cols, render.frame.info.rows)
    }
    const payload = render.frame.type === 'snapshot' ? render.frame.screen : render.frame.data
    if (payload.length === 0) {
      // A fresh background terminal legitimately opens with an empty snapshot;
      // the acknowledgement is still required before DSH will stream output.
      view.acknowledge(render.revision)
    } else {
      terminal.write(payload, () => { view.acknowledge(render.revision) })
    }
    if (render.frame.type === 'snapshot') scheduleFitRef.current()
  }, [state.render, terminalReady, view])

  const phase = state.phase
  const info = state.info
  const ended = info?.state === 'exited' || phase === 'closed'
  const missing = state.issue === 'missingTerminal'
  const retry = !ended && !missing && (phase === 'failed' || phase === 'disconnected')
  const status =
    missing
      ? '该终端已不可用'
      : phase === 'idle' || phase === 'loading'
        ? '正在读取终端…'
        : phase === 'creating'
          ? '正在创建终端…'
          : phase === 'connecting'
            ? '正在连接终端…'
            : phase === 'disconnected'
              ? '终端连接已中断'
              : phase === 'closed'
                ? '终端已关闭'
                : info?.state === 'exited'
                  ? `进程已退出${typeof info.exitCode === 'number' ? `（${info.exitCode}）` : ''}`
                  : info?.state === 'failed'
                    ? '终端不可用'
                    : phase === 'connected' && info?.state === 'running' && !state.writable
                      ? '由智能体控制 · 输入任意键接管'
                      : info?.state === 'running'
                        ? '运行中'
                        : phase === 'failed'
                          ? '连接失败'
                          : undefined
  const errorText = terminalError ?? (phase === 'failed' || phase === 'disconnected' ? state.error ?? '连接失败' : state.error)
  const retryAction = () => {
    if (missing) void view.refresh().catch((error: unknown) => setTerminalError(messageOf(error)))
    else if (phase === 'disconnected' && info) view.connect()
    else void view.refresh().catch((error: unknown) => setTerminalError(messageOf(error)))
  }

  usePaneEditFocus(paneId, () => {
    const terminal = terminalRef.current
    const host = hostRef.current
    if (!terminal || !host) return false
    terminal.focus()
    return host.contains(document.activeElement)
  })

  return (
    <div
      className="terminal-pane dsh-terminal-pane"
      data-testid="dsh-terminal-pane"
      data-dsh-terminal-id={tab.dshTerminalId ?? ''}
      data-terminal-page-id={tab.id}
      data-terminal-status={phase}
      data-workbench-keyboard-passthrough="true"
    >
      <div ref={hostRef} className="terminal-host" data-testid="dsh-terminal-screen" />
      {!terminalReady && !terminalError && (
        <div className="terminal-overlay" role="status">
          <LoaderCircle size={17} className="spin" aria-hidden="true" />
          <span>正在准备 DSH 持久终端…</span>
        </div>
      )}
      {terminalError && (
        <div className="terminal-overlay terminal-overlay-error" role="alert">
          <AlertTriangle size={22} aria-hidden="true" />
          <strong>终端无法显示</strong>
          <p>{terminalError}</p>
          <button type="button" className="primary-button" onClick={retryAction}>
            <RotateCcw size={13} /> 重试
          </button>
        </div>
      )}
      <div className="terminal-statusbar">
        <span className="terminal-engine">DSH 持久终端</span>
        {status && (
          <span
            className={`terminal-status-text ${
              missing || phase === 'failed' || info?.state === 'failed'
                ? 'status-failed'
                : ended
                  ? 'status-exited'
                  : status === '运行中'
                    ? 'status-running'
                    : ''
            }`}
            role={missing || phase === 'failed' ? 'alert' : 'status'}
          >
            {status}
          </span>
        )}
        {retry && (
          <button type="button" className="terminal-restart-button" onClick={retryAction}>
            <RotateCcw size={11} aria-hidden="true" /> 重新连接
          </button>
        )}
        {missing && (
          <button type="button" className="terminal-restart-button" onClick={retryAction}>
            <RotateCcw size={11} aria-hidden="true" /> 重新检查
          </button>
        )}
        <span className="terminal-spacer" />
        {errorText && errorText !== status && (
          <span className="terminal-shell" title={errorText}>{errorText}</span>
        )}
        {info?.title && <span className="terminal-shell" title={info.title}>{info.title}</span>}
      </div>
    </div>
  )
}
