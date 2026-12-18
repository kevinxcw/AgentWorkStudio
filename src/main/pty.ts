import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { WebContents } from 'electron'
import { app, ipcMain } from 'electron'
import type { PtyDataEvent, PtyExitEvent, PtyStartRequest, PtyStartResult } from '../shared/types'

interface PtySession {
  id: string
  child: ChildProcessWithoutNullStreams
  ownerId: number
  ended: boolean
  exitNotified: boolean
  killTimer?: NodeJS.Timeout
}

const sessions = new Map<string, PtySession>()

function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback
  return Math.min(max, Math.max(min, number))
}

function scriptPath(): string {
  const override = process.env.WORKBENCH_PTY_BRIDGE
  if (override) return override
  return join(app.getAppPath(), 'resources', 'pty_bridge.py')
}

function pythonExecutable(): string {
  if (process.env.WORKBENCH_PYTHON) return process.env.WORKBENCH_PYTHON
  return existsSync('/usr/bin/python3') ? '/usr/bin/python3' : 'python3'
}

function send(owner: WebContents, channel: string, payload: object): void {
  if (!owner.isDestroyed()) owner.send(channel, payload)
}

function sendInput(session: PtySession, message: object): void {
  if (session.ended || session.child.stdin.destroyed || !session.child.stdin.writable) return
  try {
    session.child.stdin.write(JSON.stringify(message) + '\n')
  } catch {
    // The exit event will clean this session up.
  }
}

function finish(session: PtySession): void {
  if (session.ended) return
  session.ended = true
  if (session.killTimer) clearTimeout(session.killTimer)
  sessions.delete(session.id)
}

function notifyExit(session: PtySession, owner: WebContents, code: number | null): void {
  if (session.exitNotified) return
  session.exitNotified = true
  send(owner, 'pty:exit', { id: session.id, code, signal: null } satisfies PtyExitEvent)
}

function killSession(session: PtySession): void {
  if (session.ended) return
  sendInput(session, { type: 'close' })
  if (session.killTimer) return
  session.killTimer = setTimeout(() => {
    if (!session.ended) {
      try {
        session.child.kill('SIGTERM')
      } catch {
        // already gone
      }
      setTimeout(() => {
        if (!session.ended) {
          try {
            session.child.kill('SIGKILL')
          } catch {
            // already gone
          }
        }
      }, 500).unref()
    }
  }, 400)
  session.killTimer.unref()
}

function startPty(owner: WebContents, request: PtyStartRequest, cwd: string | null): PtyStartResult {
  const cols = clampInteger(request?.cols, 2, 500, 80)
  const rows = clampInteger(request?.rows, 1, 300, 24)
  const shell = process.env.SHELL || '/bin/zsh'
  const workingDirectory = cwd ?? process.cwd()
  const child = spawn(pythonExecutable(), [scriptPath(), workingDirectory, String(cols), String(rows), shell], {
    cwd: workingDirectory,
    env: process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const id = randomUUID()
  const session: PtySession = { id, child, ownerId: owner.id, ended: false, exitNotified: false }
  sessions.set(id, session)

  const lines = createInterface({ input: child.stdout })
  lines.on('line', (line) => {
    let frame: { type?: string; data?: string; error?: string; code?: number | null } | null = null
    try {
      frame = JSON.parse(line)
    } catch {
      return
    }
    if (!frame) return
    if (frame.type === 'data' && typeof frame.data === 'string') {
      send(owner, 'pty:data', { id, data: frame.data } satisfies PtyDataEvent)
    } else if (frame.type === 'fatal' && typeof frame.error === 'string') {
      send(owner, 'pty:data', {
        id,
        data: Buffer.from(`\r\n[终端桥接进程错误]\r\n${frame.error.slice(-1500)}\r\n`).toString('base64'),
      } satisfies PtyDataEvent)
    }
    // The child-process 'exit' event is the single source of truth for the
    // final exit notification; the bridge's own "exit" frame is informative.
  })

  let stderr = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-4000)
  })
  child.on('error', (error) => {
    send(owner, 'pty:data', {
      id,
      data: Buffer.from(`\r\n[无法启动终端：${error.message}]\r\n`).toString('base64'),
    } satisfies PtyDataEvent)
    notifyExit(session, owner, 1)
    finish(session)
  })
  child.on('exit', (code, signal) => {
    if (!session.ended) {
      if (code !== 0) {
        send(owner, 'pty:data', {
          id,
          data: Buffer.from(
            `\r\n[终端桥接进程退出，退出码 ${code ?? '未知'}]\r\n${stderr.slice(-1500) || '（没有错误输出）'}\r\n`,
          ).toString('base64'),
        } satisfies PtyDataEvent)
      }
      finish(session)
    }
    notifyExit(session, owner, code)
  })

  return { id, shell, cwd: workingDirectory }
}

export function attachPtyIpc(getWorkspaceRoot: () => string | null): void {
  ipcMain.handle('pty:start', (event, request: PtyStartRequest) =>
    startPty(event.sender, request, getWorkspaceRoot()),
  )

  ipcMain.on('pty:write', (event, payload: { id?: string; data?: string }) => {
    const id = typeof payload?.id === 'string' ? payload.id : ''
    const session = sessions.get(id)
    if (!session || session.ownerId !== event.sender.id) return
    if (typeof payload.data !== 'string' || payload.data.length > 1_000_000) return
    sendInput(session, { type: 'input', data: Buffer.from(payload.data, 'utf8').toString('base64') })
  })

  ipcMain.on('pty:resize', (event, payload: { id?: string; cols?: number; rows?: number }) => {
    const session = sessions.get(typeof payload?.id === 'string' ? payload.id : '')
    if (!session || session.ownerId !== event.sender.id) return
    const cols = clampInteger(payload.cols, 2, 500, 80)
    const rows = clampInteger(payload.rows, 1, 300, 24)
    sendInput(session, { type: 'resize', cols, rows })
  })

  ipcMain.handle('pty:kill', (event, id: string) => {
    const session = sessions.get(id)
    if (session && session.ownerId === event.sender.id) killSession(session)
  })

  app.on('web-contents-created', (_event, contents) => {
    contents.once('destroyed', () => {
      for (const session of sessions.values()) {
        if (session.ownerId === contents.id) killSession(session)
      }
    })
  })
}

export function disposeAllPtys(): void {
  for (const session of [...sessions.values()]) killSession(session)
}
