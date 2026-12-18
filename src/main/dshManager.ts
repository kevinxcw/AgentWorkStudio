import { spawn, type ChildProcess } from 'node:child_process'
import { accessSync, constants as fsConstants, existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { DshRuntimeStatus } from '../shared/types'

const DEFAULT_START_TIMEOUT_MS = 45_000
const DEFAULT_STOP_TIMEOUT_MS = 2_500
const MAX_STDERR_CHARS = 8_192

export interface DshLaunch {
  command: string
  args: string[]
  env: NodeJS.ProcessEnv
}

export type DshLaunchResolution = { ok: true; launch: DshLaunch } | { ok: false; message: string }

export interface DshManagerOptions {
  resolveLaunch?: (env?: NodeJS.ProcessEnv) => DshLaunchResolution
  spawnProcess?: typeof spawn
  startTimeoutMs?: number
  stopTimeoutMs?: number
}

/**
 * Remove credentials from text that may end up in the UI or logs. Error
 * output should be useful, but a `?token=...` query is never diagnostic.
 */
export function redactDshMessage(text: string): string {
  return text
    .replace(/([?&]token=)[^&\s"'<>]+/gi, '$1<redacted>')
    .replace(/(https?:\/\/[^\s"'<>]*?)token=[^&\s"'<>]+/gi, '$1token=<redacted>')
    .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, '')
}

function cleanLine(line: string): string {
  return line.replace(/\r$/, '').replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, '').trim()
}

/**
 * DSH prints `dsh web: <url>` on stdout once its listener and web bundle are
 * ready. The URL includes this process' login token, so it is returned only
 * after checking that it is an HTTP(S) loopback URL.
 */
export function extractDshReadyUrl(line: string): string | null {
  const match = cleanLine(line).match(/^dsh web:\s*(https?:\/\/\S+)\s*$/i)
  if (!match) return null
  try {
    const url = new URL(match[1])
    const host = url.hostname.replace(/^\[|\]$/g, '')
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') return null
    return url.toString()
  } catch {
    return null
  }
}

function lastDiagnostic(stderr: string): string {
  const lines = redactDshMessage(stderr)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length === 0) return ''
  return lines.slice(-3).join(' · ').slice(0, 900)
}

function errorStatus(message: string): DshRuntimeStatus {
  return { state: 'error', url: null, message: redactDshMessage(message), pid: null }
}

function stoppedStatus(): DshRuntimeStatus {
  return { state: 'stopped', url: null, message: null, pid: null }
}

function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false
    accessSync(path, fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

function findOnPath(name: string, env: NodeJS.ProcessEnv): string | null {
  const pathValue = env.PATH ?? ''
  for (const directory of pathValue.split(delimiter)) {
    if (!directory) continue
    const candidate = join(directory, name)
    if (isExecutableFile(candidate)) return candidate
  }
  return null
}

function childEnvironment(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...parent }
  // These belong to the Harness session that happened to launch the
  // workbench, not to the new standalone `dsh web` process.
  delete env.DSH_WEB_URL
  delete env.DSH_PROFILE
  delete env.DSH_PROFILE_DIR
  delete env.ELECTRON_RUN_AS_NODE
  return env
}

/**
 * Find a DSH CLI. Finder-launched Electron apps do not inherit the user's
 * shell PATH, so the installed Desktop app's bundled CLI wrapper is checked
 * as a fallback after PATH. `WORKBENCH_DSH_BIN` explicitly selects a binary.
 */
export function resolveDshLaunch(env: NodeJS.ProcessEnv = process.env): DshLaunchResolution {
  const childEnv = childEnvironment(env)
  const explicit = env.WORKBENCH_DSH_BIN?.trim()
  if (explicit) {
    if (!existsSync(explicit)) {
      return { ok: false, message: `WORKBENCH_DSH_BIN 指向的文件不存在：${explicit}` }
    }
    if (!isExecutableFile(explicit)) {
      return { ok: false, message: `WORKBENCH_DSH_BIN 不是可执行文件：${explicit}` }
    }
    return { ok: true, launch: { command: explicit, args: ['web', '--no-open', '--port', '0'], env: childEnv } }
  }

  const fromPath = findOnPath(process.platform === 'win32' ? 'dsh.cmd' : 'dsh', env)
  if (fromPath) {
    return { ok: true, launch: { command: fromPath, args: ['web', '--no-open', '--port', '0'], env: childEnv } }
  }

  const home = env.HOME || homedir()
  const bundledCandidates =
    process.platform === 'darwin'
      ? [
          '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
          '/usr/local/bin/dsh',
          '/opt/homebrew/bin/dsh',
          join(home, 'Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh'),
        ]
      : process.platform === 'linux'
        ? [
            '/usr/local/bin/dsh',
            '/usr/bin/dsh',
            join(home, '.local/bin/dsh'),
          ]
        : []

  for (const candidate of bundledCandidates) {
    if (isExecutableFile(candidate)) {
      return {
        ok: true,
        launch: { command: candidate, args: ['web', '--no-open', '--port', '0'], env: childEnv },
      }
    }
  }

  // Development / npm installs may expose the CLI package without a `dsh`
  // wrapper on PATH. If the launching environment names both the Node-capable
  // Electron runtime and the CLI package, run that package directly.
  const node = env.DSH_NODE_EXECUTABLE
  const installDir = env.DSH_INSTALL_DIR
  if (node && installDir) {
    const bin = join(installDir, 'lib', 'bin.js')
    if (isExecutableFile(node) && existsSync(bin)) {
      return {
        ok: true,
        launch: {
          command: node,
          args: [bin, 'web', '--no-open', '--port', '0'],
          env: { ...childEnv, ELECTRON_RUN_AS_NODE: '1' },
        },
      }
    }
  }

  return {
    ok: false,
    message:
      '没有找到 dsh 命令。请安装 DeepSeek Harness，把 dsh 加入 PATH，或用 WORKBENCH_DSH_BIN 指定可执行文件。',
  }
}

/**
 * Owns one optional `dsh web --no-open --port 0` child process. URLs and
 * tokens stay in memory and are broadcast only to this app's windows.
 * External DSH servers are never stopped by this manager.
 */
export class DshManager {
  private readonly resolveLaunch: () => DshLaunchResolution
  private readonly spawnProcess: typeof spawn
  private readonly startTimeoutMs: number
  private readonly stopTimeoutMs: number
  private readonly notify: (status: DshRuntimeStatus) => void
  private child: ChildProcess | null = null
  private status: DshRuntimeStatus = stoppedStatus()
  private lifecycle = 0
  private pendingStart: {
    promise: Promise<DshRuntimeStatus>
    finish: (status: DshRuntimeStatus) => void
    cancelTimer: () => void
  } | null = null

  constructor(notify: (status: DshRuntimeStatus) => void, options: DshManagerOptions = {}) {
    this.notify = notify
    this.resolveLaunch = () => (options.resolveLaunch ?? resolveDshLaunch)()
    this.spawnProcess = options.spawnProcess ?? spawn
    this.startTimeoutMs = options.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS
    this.stopTimeoutMs = options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS
  }

  getStatus(): DshRuntimeStatus {
    return { ...this.status }
  }

  private update(status: DshRuntimeStatus): void {
    this.status = status
    this.notify({ ...status })
  }

  start(): Promise<DshRuntimeStatus> {
    if (this.status.state === 'running' && this.child) return Promise.resolve(this.getStatus())
    if (this.pendingStart) return this.pendingStart.promise

    // A previous failed or exited lifecycle has no usable child. Make sure
    // its late events cannot touch the new lifecycle.
    if (this.child) {
      this.lifecycle += 1
      const stale = this.child
      this.child = null
      this.terminate(stale, this.stopTimeoutMs)
    }

    const resolution = this.resolveLaunch()
    if (!resolution.ok) {
      const status = errorStatus(resolution.message)
      this.update(status)
      return Promise.resolve(status)
    }

    let child: ChildProcess
    try {
      child = this.spawnProcess(resolution.launch.command, resolution.launch.args, {
        env: resolution.launch.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      const status = errorStatus(`无法启动 DSH Web：${(error as Error).message}`)
      this.update(status)
      return Promise.resolve(status)
    }

    const id = ++this.lifecycle
    this.child = child
    let finish!: (status: DshRuntimeStatus) => void
    const promise = new Promise<DshRuntimeStatus>((resolve) => {
      finish = resolve
    })
    let settled = false
    let ready = false
    let stdoutBuffer = ''
    let stderr = ''
    let startupTimer: NodeJS.Timeout | null = null
    const cancelTimer = (): void => {
      if (!startupTimer) return
      clearTimeout(startupTimer)
      startupTimer = null
    }

    const settle = (status: DshRuntimeStatus): void => {
      if (settled || id !== this.lifecycle) return
      settled = true
      cancelTimer()
      this.pendingStart = null
      this.update(status)
      finish(status)
    }

    this.pendingStart = { promise, finish, cancelTimer }
    this.update({ state: 'starting', url: null, message: '正在启动本机 DSH Web…', pid: child.pid ?? null })

    startupTimer = setTimeout(() => {
      if (id !== this.lifecycle || settled) return
      const message = `DSH Web 在 ${Math.round(this.startTimeoutMs / 1000)} 秒内没有就绪。${lastDiagnostic(stderr)}`
      if (this.child === child) this.child = null
      settle(errorStatus(message))
      this.terminate(child, 1_000)
    }, this.startTimeoutMs)

    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      if (id !== this.lifecycle || ready) return
      stdoutBuffer += chunk
      // The ready line is short; cap only an unusually chatty/nonconforming stdout.
      if (stdoutBuffer.length > 32_768) stdoutBuffer = stdoutBuffer.slice(-16_384)
      let newline = stdoutBuffer.indexOf('\n')
      while (newline >= 0) {
        const line = stdoutBuffer.slice(0, newline)
        stdoutBuffer = stdoutBuffer.slice(newline + 1)
        const url = extractDshReadyUrl(line)
        if (url) {
          ready = true
          settle({ state: 'running', url, message: '本机 DSH Web 已启动', pid: child.pid ?? null })
          return
        }
        newline = stdoutBuffer.indexOf('\n')
      }
    })

    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      if (id !== this.lifecycle) return
      stderr = (stderr + chunk).slice(-MAX_STDERR_CHARS)
    })

    child.once('error', (error) => {
      if (id !== this.lifecycle || this.child !== child) return
      this.child = null
      const message = `无法启动 DSH Web：${error.message}`
      if (!ready) settle(errorStatus(message))
      else this.update(errorStatus(`DSH Web 进程出错：${error.message}`))
    })

    child.once('exit', (code, signal) => {
      if (id !== this.lifecycle || this.child !== child) return
      this.child = null
      if (!ready) {
        const reason = lastDiagnostic(stderr) || `退出码 ${code ?? signal ?? '未知'}`
        settle(errorStatus(`DSH Web 启动失败：${reason}`))
        return
      }
      const detail = lastDiagnostic(stderr)
      const how = code !== null ? `退出码 ${code}` : `信号 ${signal ?? '未知'}`
      this.update(errorStatus(`DSH Web 已退出（${how}）。${detail ? ` ${detail}` : ''}`.trim()))
    })

    return promise
  }

  stop(): Promise<DshRuntimeStatus> {
    const child = this.child
    const pending = this.pendingStart
    this.child = null
    this.pendingStart = null
    this.lifecycle += 1
    const stopped = stoppedStatus()
    if (this.status.state !== 'stopped' || this.status.message !== null) this.update(stopped)
    pending?.cancelTimer()
    pending?.finish(stopped)
    if (!child) return Promise.resolve(this.getStatus())
    return this.terminate(child, this.stopTimeoutMs).then(() => this.getStatus())
  }

  /** Synchronous best-effort shutdown for Electron's before-quit event. */
  dispose(): void {
    const child = this.child
    const pending = this.pendingStart
    this.child = null
    this.pendingStart = null
    this.lifecycle += 1
    const stopped = stoppedStatus()
    pending?.cancelTimer()
    pending?.finish(stopped)
    if (this.status.state !== 'stopped') this.status = stopped
    if (!child) return
    try {
      child.kill('SIGTERM')
    } catch {
      // Already gone.
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        // Already gone.
      }
    }, 1_500)
    timer.unref()
  }

  private terminate(child: ChildProcess, graceMs: number): Promise<void> {
    return new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolve()
        return
      }
      let done = false
      const finish = (): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve()
      }
      child.once('exit', finish)
      child.once('error', finish)
      const timer = setTimeout(() => {
        if (done) return
        try {
          child.kill('SIGKILL')
        } catch {
          // Already gone.
        }
        finish()
      }, graceMs)
      timer.unref()
      try {
        child.kill('SIGTERM')
      } catch {
        finish()
      }
    })
  }
}
