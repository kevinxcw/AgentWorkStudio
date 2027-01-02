import { afterEach, describe, expect, it } from 'vitest'
import type { PtyReadResult, PtyStartRequest, PtyStartResult } from '../src/shared/types'
import {
  LocalTerminalRuntime,
  decodeTerminalChunk,
  subscribeLocalTerminalExit,
  type LocalTerminalExitEvent,
  type LocalTerminalRuntimeApi,
} from '../src/client/ui/runtime/localTerminalRuntime'

const flush = async (): Promise<void> => {
  for (let index = 0; index < 8; index++) await Promise.resolve()
}

class FakeTimers {
  private nextId = 1
  private jobs = new Map<number, { callback: () => void; delay: number }>()
  schedule = (callback: () => void, delay: number): ReturnType<typeof setTimeout> => {
    const id = this.nextId++
    this.jobs.set(id, { callback, delay })
    return id as unknown as ReturnType<typeof setTimeout>
  }
  cancel = (timer: ReturnType<typeof setTimeout>): void => {
    this.jobs.delete(timer as unknown as number)
  }
  get size(): number {
    return this.jobs.size
  }
  async runNext(): Promise<void> {
    const first = [...this.jobs.entries()].sort((a, b) => a[0] - b[0])[0]
    if (!first) throw new Error('no scheduled task')
    this.jobs.delete(first[0])
    first[1].callback()
    await flush()
  }
}

class FakePtyApi implements LocalTerminalRuntimeApi {
  starts: PtyStartRequest[] = []
  writes: Array<{ key: string; data: string }> = []
  resizes: Array<{ key: string; cols: number; rows: number }> = []
  chunks: Array<{ seq: number; data: string }> = []
  nextSeq = 0
  exited = false
  code: number | null = null
  cwd = '/tmp/work'

  emit(text: string): void {
    this.chunks.push({ seq: ++this.nextSeq, data: btoa(text) })
  }
  async ptyStart(request: PtyStartRequest): Promise<PtyStartResult> {
    this.starts.push(request)
    return { id: request.key, shell: '/bin/zsh', cwd: request.cwd ?? this.cwd }
  }
  async ptyRead(_key: string, after: number): Promise<PtyReadResult> {
    return {
      chunks: this.chunks.filter((chunk) => chunk.seq > after),
      next: this.nextSeq,
      exited: this.exited,
      code: this.code,
      cwd: this.cwd,
    }
  }
  async ptyWrite(key: string, data: string): Promise<void> {
    this.writes.push({ key, data })
  }
  async ptyResize(key: string, cols: number, rows: number): Promise<void> {
    this.resizes.push({ key, cols, rows })
  }
}

let runtime: LocalTerminalRuntime | null = null
let timers: FakeTimers | null = null

afterEach(() => {
  runtime?.dispose()
  runtime = null
  timers = null
})

function createRuntime() {
  timers = new FakeTimers()
  const api = new FakePtyApi()
  runtime = new LocalTerminalRuntime('pane-terminal-test', '/tmp/work', {
    api,
    schedule: timers.schedule,
    cancel: timers.cancel,
  })
  return { runtime, api, timers }
}

describe('local terminal client runtime', () => {
  it('keeps polling the same PTY while no renderer is mounted and replays the raw output', async () => {
    const { runtime, api, timers } = createRuntime()
    runtime.ensureStarted()
    await flush()
    expect(api.starts).toHaveLength(1)
    expect(api.starts[0]).toMatchObject({ key: 'pane-terminal-test', cols: 80, rows: 24, cwd: '/tmp/work' })
    expect(runtime.getSnapshot().status).toBe('running')
    expect(timers.size).toBe(1)

    const liveChunks: string[] = []
    const unsubscribeLive = runtime.subscribeData((chunk) => liveChunks.push(chunk))
    await timers.runNext()
    // No renderer listening yet: output is still consumed and cached.
    unsubscribeLive()
    api.emit('hello ')
    await timers.runNext()
    api.emit('world')
    await timers.runNext()
    expect(api.starts).toHaveLength(1)
    expect(liveChunks).toEqual([])

    // A remount attaches a new consumer and replays the full byte stream before
    // subscribing to future chunks.
    const replayed = runtime.getChunks().map((chunk) => new TextDecoder().decode(decodeTerminalChunk(chunk)))
    expect(replayed.join('')).toBe('hello world')
    const future: string[] = []
    const unsubscribe = runtime.subscribeData((chunk) => future.push(chunk))
    api.emit(' again')
    await timers.runNext()
    expect(future).toHaveLength(1)
    expect(new TextDecoder().decode(decodeTerminalChunk(future[0]))).toBe(' again')
    expect(api.starts).toHaveLength(1)
    unsubscribe()
  })

  it('does not restart or lose input when the frontend subscriber goes away', async () => {
    const { runtime, api, timers } = createRuntime()
    runtime.ensureStarted()
    await flush()
    await timers.runNext()
    await runtime.write('pwd\r')
    runtime.resize(132, 43)
    expect(api.writes).toEqual([{ key: 'pane-terminal-test', data: 'pwd\r' }])
    expect(api.resizes).toContainEqual({ key: 'pane-terminal-test', cols: 132, rows: 43 })
    api.emit('continuation\n')
    await timers.runNext()
    expect(runtime.getSnapshot().cwd).toBe('/tmp/work')
    expect(api.starts).toHaveLength(1)
  })

  it('records exit output/status, then recreates only the frontend generation on retry', async () => {
    const { runtime, api, timers } = createRuntime()
    runtime.ensureStarted()
    await flush()
    await timers.runNext()
    api.emit('before exit')
    api.exited = true
    api.code = 7
    await timers.runNext()
    expect(runtime.getSnapshot()).toMatchObject({ status: 'exited', exitCode: 7, generation: 0 })
    expect(timers.size).toBe(0)
    const text = runtime.getChunks().map((chunk) => new TextDecoder().decode(decodeTerminalChunk(chunk))).join('')
    expect(text).toContain('before exit')
    expect(text).toContain('进程已退出，退出码 7')

    api.exited = false
    api.code = null
    api.chunks = []
    api.nextSeq = 0
    runtime.restart()
    await flush()
    expect(runtime.getSnapshot()).toMatchObject({ status: 'running', exitCode: null, generation: 1 })
    expect(api.starts).toHaveLength(2)
    expect(runtime.getChunks()).toEqual([])
    api.emit('fresh')
    await timers.runNext()
    expect(runtime.getChunks()).toHaveLength(1)
    expect(new TextDecoder().decode(decodeTerminalChunk(runtime.getChunks()[0]))).toBe('fresh')
  })

  it('publishes one exit event with the stable page id for auto-close listeners', async () => {
    const { runtime, api, timers } = createRuntime()
    const events: LocalTerminalExitEvent[] = []
    const unsubscribe = subscribeLocalTerminalExit((event) => events.push(event))
    try {
      runtime.ensureStarted()
      await flush()
      await timers.runNext()
      expect(events).toEqual([])

      api.exited = true
      api.code = 23
      await timers.runNext()
      expect(events).toEqual([
        { tabId: 'pane-terminal-test', exitCode: 23, generation: 0 },
      ])
      expect(timers.size).toBe(0)
    } finally {
      unsubscribe()
    }
  })

  it('cancels timers when its pane is actually retired', async () => {
    const { runtime, api, timers } = createRuntime()
    runtime.ensureStarted()
    await flush()
    await timers.runNext()
    runtime.dispose()
    expect(timers.size).toBe(0)
    expect(runtime.getChunks()).toEqual([])
    expect(api.starts).toHaveLength(1)
    await runtime.write('ignored')
    expect(api.writes).toEqual([])
  })

  it('parks and reclaims a live renderer only for the matching theme/settings key', async () => {
    const { runtime } = createRuntime()
    let disposed = 0
    runtime.parkView('generation-0|theme-a', () => {
      disposed += 1
    })
    expect(disposed).toBe(0)
    expect(runtime.claimView('generation-0|theme-a')).toBe(true)
    expect(disposed).toBe(0)
    expect(runtime.claimView('generation-0|theme-a')).toBe(false)

    runtime.parkView('generation-0|theme-a', () => {
      disposed += 1
    })
    expect(runtime.claimView('generation-0|theme-b')).toBe(false)
    expect(disposed).toBe(1)
    expect(runtime.claimView('generation-0|theme-a')).toBe(false)

    runtime.parkView('generation-0|theme-a', () => {
      disposed += 1
    })
    runtime.dispose()
    expect(disposed).toBe(2)
    expect(runtime.isDisposed()).toBe(true)
    runtime.parkView('late', () => {
      disposed += 1
    })
    expect(disposed).toBe(3)
  })
})
