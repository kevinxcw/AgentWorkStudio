import { afterEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { StateStore } from '../src/host/stateStore'
import { WorkbenchHost } from '../src/host/workbenchHost'
import { createInitialState, toPersistedState } from '../src/client/ui/state/workbench'

const cleanup: string[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function tempDir(): Promise<string> {
  const dir = await fs.realpath(await mkdtemp(join(tmpdir(), 'agent-work-studio-host-')))
  cleanup.push(dir)
  return dir
}

describe('StateStore', () => {
  it('atomically saves and reloads validated canvas state', async () => {
    const dir = await tempDir()
    const store = new StateStore(dir)
    expect(await store.load()).toBeNull()
    const snapshot = toPersistedState(createInitialState(dir))
    await store.save(snapshot)
    expect(await store.load()).toEqual(snapshot)
    expect(await fs.readdir(dir)).toEqual(['workbench-state.json'])
  })

  it('refuses invalid state and ignores corrupted files', async () => {
    const dir = await tempDir()
    const store = new StateStore(dir)
    await expect(store.save({ schemaVersion: 1, pages: [] })).rejects.toThrow('状态结构无效')
    await fs.writeFile(store.file, '{bad json', 'utf8')
    expect(await store.load()).toBeNull()
  })

  it('loads legacy schema 1 and schema 2 canvases as current mode-aware state', async () => {
    const dir = await tempDir()
    const store = new StateStore(dir)
    const current = toPersistedState(createInitialState(dir))
    const legacy: Record<string, unknown> = { ...current, schemaVersion: 1 }
    delete legacy.modeEnabled
    await fs.writeFile(store.file, JSON.stringify(legacy), 'utf8')
    const loaded = await store.load()
    expect(loaded).toMatchObject({ schemaVersion: 12, modeEnabled: false })
    expect(loaded?.pages).toEqual(current.pages)

    const v2 = { ...current, schemaVersion: 2, modeEnabled: true }
    await fs.writeFile(store.file, JSON.stringify(v2), 'utf8')
    expect(await store.load()).toMatchObject({ schemaVersion: 12, modeEnabled: true })
  })
})

describe('WorkbenchHost transport-neutral API', () => {
  it('serves bootstrap, state save, and file operations from one home root', async () => {
    const base = await tempDir()
    const root = join(base, 'home')
    const stateDir = join(base, 'state')
    await fs.mkdir(join(root, 'notes'), { recursive: true })
    await fs.writeFile(join(root, 'notes', 'a.md'), 'alpha', 'utf8')
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    await fs.writeFile(join(root, 'notes', 'pixel.png'), png)
    const host = new WorkbenchHost({ root, home: root, stateDir, terminal: { shell: '/bin/zsh' } })
    const snapshot = toPersistedState(createInitialState(root))
    await host.handle('state/save', { state: snapshot })
    expect(await host.handle('bootstrap', {})).toEqual({ root, home: root, state: snapshot })
    expect(await host.handle('fs/list-dir', { path: 'notes' })).toEqual([
      { name: 'a.md', path: join(root, 'notes', 'a.md'), kind: 'file', hidden: false },
      { name: 'pixel.png', path: join(root, 'notes', 'pixel.png'), kind: 'file', hidden: false },
    ])
    expect(await host.handle('fs/read-file', { path: 'notes/a.md' })).toMatchObject({ content: 'alpha', size: 5 })
    await host.handle('fs/write-file', { path: 'notes/a.md', content: 'beta' })
    expect(await fs.readFile(join(root, 'notes', 'a.md'), 'utf8')).toBe('beta')
    await expect(host.handle('fs/stat', { path: join(root, 'notes', 'a.md') })).resolves.toMatchObject({
      kind: 'file',
    })
    await expect(host.handle('fs/read-image', { path: 'notes/pixel.png' })).resolves.toMatchObject({
      mime: 'image/png',
      base64: png.toString('base64'),
    })
    await expect(host.handle('fs/read-file', { path: join(base, 'missing.md') })).rejects.toThrow()
    await expect(host.handle('missing-route', {})).rejects.toThrow('未知')
    host.dispose()
  })

  it('reloads the same state written by a previous Host instance', async () => {
    const base = await tempDir()
    const root = join(base, 'home')
    await fs.mkdir(root, { recursive: true })
    const first = new WorkbenchHost({ root, home: root, stateDir: join(base, 'state') })
    const snapshot = toPersistedState(createInitialState(root))
    await first.handle('state/save', { state: snapshot })
    first.dispose()
    const second = new WorkbenchHost({ root, home: root, stateDir: join(base, 'state') })
    expect(await second.handle('bootstrap', {})).toEqual({ root, home: root, state: snapshot })
    second.dispose()
  })

  it('routes read-only documents and default-app opening through the Host API', async () => {
    const base = await tempDir()
    const root = join(process.cwd(), 'tests', 'fixtures', 'documents')
    let openedPath: string | undefined
    const host = new WorkbenchHost({
      root,
      home: root,
      stateDir: join(base, 'state'),
      documents: {
        launch: ((_command: string, args: string[]) => {
          openedPath = args[0]
          const child = new EventEmitter() as any
          child.unref = () => undefined
          queueMicrotask(() => child.emit('spawn'))
          return child
        }) as any,
      },
    })
    try {
      const pdf = await host.handle('fs/read-document', { path: 'sample.pdf' }) as { kind: string; mime: string }
      expect(pdf).toMatchObject({ kind: 'pdf', mime: 'application/pdf' })
      const xlsx = await host.handle('fs/read-document', { path: 'sample.xlsx' }) as { kind: string; workbook: unknown }
      expect(xlsx.kind).toBe('xlsx')
      expect(xlsx.workbook).toBeTruthy()
      await expect(host.handle('fs/open-external', { path: 'sample.docx' })).resolves.toEqual({ opened: true })
      expect(openedPath).toBe(join(root, 'sample.docx'))
      await expect(host.handle('fs/open-external', { path: 'missing.pdf' })).rejects.toThrow()
    } finally {
      host.dispose()
    }
  })

  it('finds Obsidian-style basename targets without leaving the workspace root', async () => {
    const base = await tempDir()
    const root = join(base, 'vault')
    await fs.mkdir(join(root, 'daily'), { recursive: true })
    await fs.mkdir(join(root, 'node_modules', 'pkg'), { recursive: true })
    await fs.writeFile(join(root, 'daily', 'Note.md'), '# Note\n', 'utf8')
    await fs.writeFile(join(root, 'node_modules', 'pkg', 'Hidden.md'), '# Hidden\n', 'utf8')
    const host = new WorkbenchHost({ root, home: root, stateDir: join(base, 'state') })
    try {
      expect(await host.handle('fs/find-wiki-file', { root, name: 'Note.md' })).toEqual({
        path: join(root, 'daily', 'Note.md'),
      })
      expect(await host.handle('fs/find-wiki-file', { root, name: 'Hidden.md' })).toEqual({
        path: null,
      })
      await expect(
        host.handle('fs/find-wiki-file', { root, name: '../escape.md' }),
      ).rejects.toThrow('只能按文件名')
    } finally {
      host.dispose()
    }
  })
})
