import { useEffect, useRef, useState } from 'react'
import { FitAddon, Ghostty, Terminal } from 'ghostty-web'
import ghosttyWasmUrl from 'ghostty-web/ghostty-vt.wasm?url'
import { AlertTriangle, LoaderCircle, RotateCcw } from 'lucide-react'
import { useWorkbench } from '../components/WorkbenchContext'
import { baseName } from '../state/workbench'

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

export function TerminalPane({ appId }: { appId: string; paneId: string }) {
  const { state } = useWorkbench()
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
    let terminalId: string | null = null
    let stopDataListener: (() => void) | undefined
    let stopExitListener: (() => void) | undefined
    let dataSubscription: { dispose(): void } | undefined
    let resizeSubscription: { dispose(): void } | undefined
    let resizeObserver: ResizeObserver | undefined
    let fitFrame = 0

    setStatus('starting')
    setExitCode(null)
    setError(null)
    host.replaceChildren()

    const scheduleFit = () => {
      cancelAnimationFrame(fitFrame)
      fitFrame = requestAnimationFrame(() => {
        if (disposed) return
        try {
          fitAddon?.fit()
        } catch {
          // The host can briefly have zero size while a page is hidden.
        }
      })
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
          theme: {
            background: '#080b10',
            foreground: '#d8e2ef',
            cursor: '#f6b96a',
            cursorAccent: '#080b10',
            selectionBackground: '#33445c',
            selectionForeground: '#ffffff',
            black: '#11161e',
            red: '#ef7f88',
            green: '#8bd49c',
            yellow: '#e5bf72',
            blue: '#7fa8ee',
            magenta: '#c39ae8',
            cyan: '#74c7d3',
            white: '#c6d0dd',
            brightBlack: '#596779',
            brightRed: '#ff9aa1',
            brightGreen: '#a2e5b1',
            brightYellow: '#f3d38f',
            brightBlue: '#9ec0fa',
            brightMagenta: '#d8b5f3',
            brightCyan: '#8cd8e2',
            brightWhite: '#ffffff',
          },
        })
        fitAddon = new FitAddon()
        terminal.loadAddon(fitAddon)
        terminal.open(host)
        fitAddon.fit()

        stopDataListener = window.workbench.pty.onData((event) => {
          if (event.id !== terminalId || !terminal) return
          terminal.write(decodeBase64(event.data))
        })
        stopExitListener = window.workbench.pty.onExit((event) => {
          if (event.id !== terminalId) return
          setExitCode(event.code)
          setStatus('exited')
          if (terminal) {
            terminal.write(`\r\n\x1b[38;5;244m[进程已退出，退出码 ${event.code ?? '未知'}]\x1b[0m\r\n`)
          }
        })

        const cols = Math.max(2, terminal.cols || 80)
        const rows = Math.max(1, terminal.rows || 24)
        const started = await window.workbench.pty.start({ cols, rows })
        if (disposed) {
          void window.workbench.pty.kill(started.id)
          return
        }
        terminalId = started.id
        setShellName(started.shell)
        setStatus('running')

        dataSubscription = terminal.onData((data) => {
          if (terminalId) window.workbench.pty.write(terminalId, data)
        })
        resizeSubscription = terminal.onResize(({ cols: newCols, rows: newRows }) => {
          if (terminalId) window.workbench.pty.resize(terminalId, newCols, newRows)
        })
        resizeObserver = new ResizeObserver(scheduleFit)
        resizeObserver.observe(host)
        scheduleFit()
        terminal.focus()
      } catch (caught) {
        if (!disposed) {
          setStatus('failed')
          setError(messageOf(caught))
        }
      }
    })()

    return () => {
      disposed = true
      cancelAnimationFrame(fitFrame)
      resizeObserver?.disconnect()
      stopDataListener?.()
      stopExitListener?.()
      dataSubscription?.dispose()
      resizeSubscription?.dispose()
      if (terminalId) void window.workbench.pty.kill(terminalId)
      try {
        terminal?.dispose()
      } catch {
        // already disposed
      }
      host.replaceChildren()
    }
  }, [attempt, state.workspaceRoot])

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
