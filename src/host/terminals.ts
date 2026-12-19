import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import type { PtyOutputChunk, PtyReadResult, PtyStartResult } from '../shared/types.js'
import { expandHomePath } from '../shared/paths.js'

const MAX_BUFFER_BYTES = 2 * 1024 * 1024

export interface TerminalManagerOptions {
  cwd: string
  home?: string
  bridgeScript?: string
  python?: string
  shell?: string
  env?: NodeJS.ProcessEnv
}

interface PtySession {
  id: string
  child: ChildProcessWithoutNullStreams
  ended: boolean
  exitCode: number | null
  output: PtyOutputChunk[]
  outputBytes: number
  nextSeq: number
  cwd: string
  killTimer?: NodeJS.Timeout
  error?: string
}

function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback
  return Math.min(max, Math.max(min, number))
}

function defaultPython(): string {
  if (existsSync('/usr/bin/python3')) return '/usr/bin/python3'
  if (existsSync('/opt/homebrew/bin/python3')) return '/opt/homebrew/bin/python3'
  return 'python3'
}

function defaultBridge(): string {
  return process.env.WORKBENCH_PTY_BRIDGE || fileURLToPath(new URL('../../resources/pty_bridge.py', import.meta.url))
}

/**
 * Owns user-level terminal shells for the plugin Host. A terminal is keyed by
 * its Workbench pane id so remounting the panel can reattach to the same shell.
 * Output is buffered with sequence numbers and polled over the local API.
 */
export class TerminalManager {
  private readonly sessions = new Map<string, PtySession>()
  private readonly cwd: string
  private readonly home: string
  private readonly bridgeScript: string
  private readonly python: string
  private readonly shell: string
  private readonly env: NodeJS.ProcessEnv

  constructor(options: TerminalManagerOptions) {
    this.cwd = options.cwd
    this.home = resolve(options.home ?? homedir())
    this.bridgeScript = options.bridgeScript ?? defaultBridge()
    this.python = options.python ?? process.env.WORKBENCH_PYTHON ?? defaultPython()
    this.shell = options.shell ?? process.env.SHELL ?? '/bin/zsh'
    this.env = options.env ?? process.env
  }

  private sendInput(session: PtySession, message: object): void {
    if (session.ended || session.child.stdin.destroyed || !session.child.stdin.writable) return
    try {
      session.child.stdin.write(JSON.stringify(message) + '\n')
    } catch {
      // The child-process exit handler owns final cleanup.
    }
  }

  private appendOutput(session: PtySession, data: string): void {
    session.output.push({ seq: ++session.nextSeq, data })
    session.outputBytes += data.length
    while (session.outputBytes > MAX_BUFFER_BYTES && session.output.length > 1) {
      const dropped = session.output.shift()
      if (dropped) session.outputBytes -= dropped.data.length
    }
  }

  private startCwd(value: unknown): string {
    if (typeof value !== 'string' || !value.trim()) return this.cwd
    const input = value.trim()
    const expanded = expandHomePath(input, this.home)
    const cwd = expanded ?? (isAbsolute(input) ? resolve(input) : null)
    if (!cwd) throw new Error('终端起始目录必须是绝对路径或 ~ 路径。')
    try {
      if (!statSync(cwd).isDirectory()) throw new Error('not a directory')
    } catch {
      throw new Error(`终端起始目录不存在或不是目录：${cwd}`)
    }
    return cwd
  }

  start(request: { key?: unknown; cols?: unknown; rows?: unknown; cwd?: unknown }): PtyStartResult {
    const key = typeof request.key === 'string' && request.key.length <= 200 ? request.key : ''
    if (!key) throw new Error('终端缺少稳定的窗格标识。')
    const cols = clampInteger(request.cols, 2, 500, 80)
    const rows = clampInteger(request.rows, 1, 300, 24)
    const existing = this.sessions.get(key)
    if (existing && !existing.ended) {
      this.sendInput(existing, { type: 'resize', cols, rows })
      return { id: key, shell: this.shell, cwd: existing.cwd }
    }
    if (existing) this.sessions.delete(key)
    const cwd = this.startCwd(request.cwd)

    const child = spawn(this.python, [this.bridgeScript, cwd, String(cols), String(rows), this.shell], {
      cwd,
      env: { ...this.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const session: PtySession = {
      id: key,
      child,
      ended: false,
      exitCode: null,
      output: [],
      outputBytes: 0,
      nextSeq: 0,
      cwd,
    }
    this.sessions.set(key, session)

    const lines = createInterface({ input: child.stdout })
    lines.on('line', (line) => {
      let frame: {
        type?: string
        data?: string
        error?: string
        code?: number | null
        cwd?: string
      } | null = null
      try {
        frame = JSON.parse(line)
      } catch {
        return
      }
      if (!frame) return
      if (frame.type === 'data' && typeof frame.data === 'string') {
        this.appendOutput(session, frame.data)
      } else if (
        frame.type === 'cwd'
        && typeof frame.cwd === 'string'
        && frame.cwd.startsWith('/')
        && !frame.cwd.includes('\0')
      ) {
        session.cwd = frame.cwd
      } else if (frame.type === 'fatal' && typeof frame.error === 'string') {
        session.error = frame.error.slice(-1500)
        this.appendOutput(
          session,
          Buffer.from('\r\n[终端桥接进程错误]\r\n' + session.error + '\r\n', 'utf8').toString('base64'),
        )
      }
    })

    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-4000)
    })
    child.on('error', (error) => {
      session.error = error.message
      this.appendOutput(
        session,
        Buffer.from('\r\n[无法启动终端：' + error.message + ']\r\n', 'utf8').toString('base64'),
      )
      this.markExited(session, 1)
    })
    child.on('exit', (code) => {
      if (!session.ended) {
        if (code !== 0 && code !== null) {
          this.appendOutput(
            session,
            Buffer.from(
              '\r\n[终端桥接进程退出，退出码 ' + code + ']\r\n' + (stderr.slice(-1500) || '（没有错误输出）') + '\r\n',
              'utf8',
            ).toString('base64'),
          )
        }
        this.markExited(session, code)
      }
    })

    return { id: key, shell: this.shell, cwd }
  }

  private markExited(session: PtySession, code: number | null): void {
    session.ended = true
    session.exitCode = code
    if (session.killTimer) clearTimeout(session.killTimer)
    session.killTimer = undefined
  }

  read(key: unknown, after: unknown): PtyReadResult {
    const session = typeof key === 'string' ? this.sessions.get(key) : undefined
    if (!session) throw new Error('终端会话不存在或已经结束。')
    const afterSeq = typeof after === 'number' && Number.isFinite(after) ? Math.floor(after) : 0
    const chunks = session.output.filter((chunk) => chunk.seq > afterSeq)
    return {
      chunks,
      next: session.nextSeq,
      exited: session.ended,
      code: session.exitCode,
      cwd: session.cwd,
      ...(session.error ? { error: session.error } : {}),
    }
  }

  write(key: unknown, data: unknown): void {
    const session = typeof key === 'string' ? this.sessions.get(key) : undefined
    if (!session) throw new Error('终端会话不存在。')
    if (typeof data !== 'string' || data.length > 1_000_000) throw new Error('无效的终端输入。')
    this.sendInput(session, { type: 'input', data: Buffer.from(data, 'utf8').toString('base64') })
  }

  resize(key: unknown, cols: unknown, rows: unknown): void {
    const session = typeof key === 'string' ? this.sessions.get(key) : undefined
    if (!session) return
    this.sendInput(session, {
      type: 'resize',
      cols: clampInteger(cols, 2, 500, 80),
      rows: clampInteger(rows, 1, 300, 24),
    })
  }

  kill(key: unknown): void {
    const session = typeof key === 'string' ? this.sessions.get(key) : undefined
    if (!session || session.ended) {
      if (session) this.sessions.delete(session.id)
      return
    }
    this.sendInput(session, { type: 'close' })
    if (session.killTimer) return
    session.killTimer = setTimeout(() => {
      if (!session.ended) {
        try {
          session.child.kill('SIGTERM')
        } catch {
          // already gone
        }
      }
    }, 400)
    session.killTimer.unref()
    this.sessions.delete(session.id)
  }

  dispose(): void {
    for (const session of [...this.sessions.values()]) this.kill(session.id)
    this.sessions.clear()
  }
}
