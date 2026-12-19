import { useEffect, useRef, useState } from 'react'
import { FitAddon, Ghostty, Terminal } from 'ghostty-web'
import ghosttyWasmUrl from '../../assets/ghostty-vt.wasm?url'
import { AlertTriangle, LoaderCircle, RotateCcw } from 'lucide-react'
import { baseName } from '../state/workbench'
import { useWorkbench } from '../components/WorkbenchContext'
import { workbenchApi } from '../../api'
import { terminalThemeFor } from './terminalTheme'

let ghosttyPromise: Promise<Ghostty> | null = null

function getGhostty(): Promise<Ghostty> {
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

export function TerminalPane({ appId, paneId }: { appId: string; paneId: string }) {
  const { state, theme, dispatch } = useWorkbench()
  const app = state.apps[appId]
  const startDirectory = app?.kind === 'terminal' ? app.directory : undefined
  const hostRef = useRef<HTMLDivElement>(null)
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
    let resizeObserver: ResizeObserver | undefined
    let fitFrame = 0
    let fitRetryTimer = 0
    let pollTimer = 0
    let startRetryTimer = 0
    let cursor = 0
    let reportedCwd = ''
    let writeChain: Promise<unknown> = Promise.resolve()

    const reportCwd = (cwd: string | undefined) => {
      if (!cwd || !cwd.startsWith('/') || cwd === reportedCwd) return
      reportedCwd = cwd
      dispatch({ type: 'setTerminalCwd', paneId, cwd })
    }

    setStatus('starting')
    setExitCode(null)
    setError(null)
    host.replaceChildren()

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
          fontSize: 13,
          fontFamily: '"SFMono-Regular", "JetBrains Mono", Menlo, Consolas, monospace',
          scrollback: 8000,
          allowTransparency: false,
          theme: terminalThemeFor(host),
        })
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
        })
        resizeObserver = new ResizeObserver(scheduleFit)
        resizeObserver.observe(host)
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
      cancelAnimationFrame(fitFrame)
      resizeObserver?.disconnect()
      dataSubscription?.dispose()
      resizeSubscription?.dispose()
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
}
