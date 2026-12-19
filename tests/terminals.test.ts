import { afterEach, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { TerminalManager } from '../src/host/terminals'

const managers: TerminalManager[] = []
const cleanup: string[] = []
afterEach(() => {
  for (const manager of managers.splice(0)) manager.dispose()
})
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function waitFor<T>(probe: () => T | undefined, timeoutMs = 3000): Promise<T> {
  const started = Date.now()
  for (;;) {
    const value = probe()
    if (value !== undefined) return value
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for terminal output')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

function decoded(chunks: { data: string }[]): string {
  return chunks.map((chunk) => Buffer.from(chunk.data, 'base64').toString('utf8')).join('')
}

describe('TerminalManager bridge protocol', () => {
  it('starts a shell bridge, streams incrementally, accepts input, resize, and exit', async () => {
    const manager = new TerminalManager({
      cwd: process.cwd(),
      bridgeScript: fileURLToPath(new URL('./fixtures/fake-terminal-bridge.py', import.meta.url)),
    })
    managers.push(manager)
    const started = manager.start({ key: 'pane-test', cols: 80, rows: 24 })
    expect(started.id).toBe('pane-test')
    let read = await waitFor(() => {
      const result = manager.read('pane-test', 0)
      return result.chunks.length ? result : undefined
    })
    expect(decoded(read.chunks)).toContain('boot')
    const cursor = read.next
    manager.write('pane-test', 'hello\n')
    read = await waitFor(() => {
      const result = manager.read('pane-test', cursor)
      return decoded(result.chunks).includes('echo:hello') ? result : undefined
    })
    expect(decoded(read.chunks)).toContain('echo:hello')
    manager.resize('pane-test', 120, 40)
    const cursor2 = read.next
    read = await waitFor(() => {
      const result = manager.read('pane-test', cursor2)
      return decoded(result.chunks).includes('resize:120x40') ? result : undefined
    })
    expect(decoded(read.chunks)).toContain('resize:120x40')
    const again = manager.start({ key: 'pane-test', cols: 100, rows: 30 })
    expect(again.id).toBe('pane-test')
    manager.write('pane-test', 'exit\n')
    const ended = await waitFor(() => {
      const result = manager.read('pane-test', read.next)
      return result.exited ? result : undefined
    })
    expect(ended.code).toBe(0)
    manager.kill('pane-test')
    expect(() => manager.read('pane-test', 0)).toThrow('不存在')
  })

  it('starts each new shell in its requested cwd and publishes later cwd protocol frames', async () => {
    const base = await mkdtemp(join(tmpdir(), 'agent-work-studio-terminal-'))
    cleanup.push(base)
    const first = join(base, 'first')
    const second = join(base, 'second')
    const manager = new TerminalManager({
      cwd: process.cwd(),
      bridgeScript: fileURLToPath(new URL('./fixtures/fake-terminal-bridge.py', import.meta.url)),
    })
    managers.push(manager)
    const started = manager.start({ key: 'custom-cwd', cols: 80, rows: 24, cwd: base })
    expect(started.cwd).toBe(base)
    const readStarted = manager.read('custom-cwd', 0)
    expect(readStarted.cwd).toBe(base)
    manager.write('custom-cwd', `cwd ${second}\n`)
    const moved = await waitFor(() => {
      const result = manager.read('custom-cwd', 0)
      return result.cwd === second ? result : undefined
    })
    expect(moved.cwd).toBe(second)
    const again = manager.start({ key: 'custom-cwd', cols: 100, rows: 30, cwd: first })
    expect(again.cwd).toBe(second)
    expect(() => manager.start({ key: 'bad-cwd', cols: 80, rows: 24, cwd: join(base, 'missing') }))
      .toThrow('起始目录')
  })
})
