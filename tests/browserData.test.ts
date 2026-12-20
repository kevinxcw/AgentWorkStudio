import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WorkbenchHost } from '../src/host/workbenchHost'
import { BrowserProfileStore } from '../src/host/browserStore'
import { browserCredentialOrigin, type BrowserCredentialSummary, type BrowserHistoryEntry } from '../src/shared/browserData'

const cleanup: string[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((path) => fs.rm(path, { recursive: true, force: true })))
})

const keys = (byte = 7) => ({ getOrCreate: async () => Buffer.alloc(32, byte) })

async function tempDir(prefix: string): Promise<string> {
  const directory = await fs.mkdtemp(join(tmpdir(), prefix))
  cleanup.push(directory)
  return directory
}

describe('local browser history and password vault', () => {
  it('keeps only HTTPS or loopback origins for credential matching', () => {
    expect(browserCredentialOrigin('https://example.com:8443/login')).toBe('https://example.com:8443')
    expect(browserCredentialOrigin('http://localhost:3000/a')).toBe('http://localhost:3000')
    expect(browserCredentialOrigin('http://127.0.0.1:8765/test')).toBe('http://127.0.0.1:8765')
    expect(browserCredentialOrigin('http://example.com/')).toBeNull()
    expect(browserCredentialOrigin('https://user:pass@example.com/')).toBeNull()
    expect(browserCredentialOrigin('file:///tmp/login')).toBeNull()
  })

  it('records, searches, updates and clears local history', async () => {
    const directory = await tempDir('aws-browser-history-')
    const store = new BrowserProfileStore(directory, keys())
    const first = await store.recordVisit('https://example.com/a', '')
    expect(first?.url).toBe('https://example.com/a')
    await store.updateVisitTitle(first?.id, 'Example A')
    await store.recordVisit('javascript:alert(1)')
    await store.recordVisit('https://example.com/b', 'Example B')
    expect((await store.queryHistory('example')).map((entry) => entry.title))
      .toEqual(['Example B', 'Example A'])
    expect(await store.queryHistory('EXAMPLE A')).toHaveLength(1)
    expect(await store.deleteHistory(first!.id)).toBe(true)
    expect(await store.queryHistory('')).toHaveLength(1)
    await store.clearHistory()
    expect(await store.queryHistory('')).toEqual([])
    await store.flush()
  })

  it('merges a rapid title update into the current visit instead of adding a duplicate', async () => {
    const directory = await tempDir('aws-browser-history-dedupe-')
    const store = new BrowserProfileStore(directory, keys())
    const visit = await store.recordVisit('https://example.com/a', '')
    const merged = await store.recordVisit('https://example.com/a', 'Example A')
    expect(merged?.id).toBe(visit?.id)
    await store.recordVisit('https://example.com/b', 'Example B')
    await store.recordVisit('https://example.com/a', 'Example A again')
    expect((await store.queryHistory('')).map((entry) => entry.url)).toEqual([
      'https://example.com/a',
      'https://example.com/b',
      'https://example.com/a',
    ])
    await store.flush()
  })

  it('encrypts saved passwords on disk and only reveals them explicitly', async () => {
    const directory = await tempDir('aws-browser-vault-')
    const store = new BrowserProfileStore(directory, keys())
    const secret = 'correct horse battery staple'
    const saved = await store.saveCredential({
      origin: 'https://example.com',
      username: 'alice',
      password: secret,
    })
    expect(saved).toMatchObject({ origin: 'https://example.com', username: 'alice' })
    expect(JSON.stringify(saved)).not.toContain(secret)
    expect(await store.listCredentials()).toEqual([saved])
    expect((await store.revealCredential(saved.id))?.password).toBe(secret)
    await store.flush()

    const disk = await fs.readFile(join(directory, 'credentials.gcm.json'), 'utf8')
    expect(disk).not.toContain(secret)
    expect(JSON.parse(disk)).toMatchObject({ version: 1, algorithm: 'aes-256-gcm' })
    expect((await fs.stat(join(directory, 'credentials.gcm.json'))).mode & 0o777).toBe(0o600)

    const reopened = new BrowserProfileStore(directory, keys())
    expect((await reopened.revealCredential(saved.id))?.password).toBe(secret)
    const updated = await reopened.saveCredential({
      id: saved.id,
      origin: 'https://example.com',
      username: 'alice',
      password: 'a new local password',
    })
    expect(updated.id).toBe(saved.id)
    expect((await reopened.revealCredential(saved.id))?.password).toBe('a new local password')
    expect(await reopened.deleteCredential(saved.id)).toBe(true)
    expect(await reopened.listCredentials()).toEqual([])
    await reopened.flush()
  })

  it('fails closed when the system key changes because the vault cannot be decrypted', async () => {
    const directory = await tempDir('aws-browser-vault-key-')
    const writer = new BrowserProfileStore(directory, keys(1))
    await writer.saveCredential({ origin: 'https://example.com', username: 'alice', password: 'secret' })
    await writer.flush()
    const before = await fs.readFile(join(directory, 'credentials.gcm.json'), 'utf8')
    const reader = new BrowserProfileStore(directory, keys(2))
    await expect(reader.listCredentials()).rejects.toThrow('无法解密本地密码库')
    expect(await fs.readFile(join(directory, 'credentials.gcm.json'), 'utf8')).toBe(before)
  })
})

describe('WorkbenchHost browser data routes', () => {
  it('records and manages history through the Host and validates URLs', async () => {
    const base = await tempDir('aws-workbench-history-routes-')
    const root = join(base, 'home')
    await fs.mkdir(root, { recursive: true })
    const host = new WorkbenchHost({
      root,
      home: root,
      stateDir: join(base, 'state'),
      browserVaultKeys: keys(),
    })
    try {
      const visit = await host.handle('browser/history/visit', {
        url: 'https://example.com/start',
        title: 'First title',
      }) as BrowserHistoryEntry
      expect(visit).toMatchObject({ url: 'https://example.com/start', title: 'First title' })
      await host.handle('browser/history/title', { id: visit.id, title: 'Updated title' })
      expect(await host.handle('browser/history/list', { query: 'updated' })).toMatchObject([
        { id: visit.id, title: 'Updated title' },
      ])
      expect(await host.handle('browser/history/delete', { id: visit.id })).toEqual({ deleted: true })
      expect(await host.handle('browser/history/list', {})).toEqual([])
      await expect(host.handle('browser/history/visit', { url: 'javascript:alert(1)' }))
        .rejects.toThrow('规范化后的 HTTP(S)')
    } finally {
      host.dispose()
    }
  })

  it('saves normalized credential origins and never puts secrets in list responses', async () => {
    const base = await tempDir('aws-workbench-vault-routes-')
    const root = join(base, 'home')
    await fs.mkdir(root, { recursive: true })
    const host = new WorkbenchHost({
      root,
      home: root,
      stateDir: join(base, 'state'),
      browserVaultKeys: keys(),
    })
    try {
      const secret = 'workbench-only-secret-123'
      const saved = await host.handle('browser/passwords/save', {
        origin: 'https://example.com/some/login?next=/',
        username: 'alice',
        password: secret,
      }) as BrowserCredentialSummary
      expect(saved).toMatchObject({ origin: 'https://example.com', username: 'alice' })
      expect(JSON.stringify(saved)).not.toContain(secret)
      expect(JSON.stringify(await host.handle('browser/passwords/list', {}))).not.toContain(secret)
      const revealed = await host.handle('browser/passwords/reveal', { id: saved.id }) as { password: string }
      expect(revealed.password).toBe(secret)
      await expect(host.handle('browser/passwords/save', {
        origin: 'http://example.com', username: 'alice', password: 'nope',
      })).rejects.toThrow('HTTPS 或本机回环 HTTP')
      expect(await host.handle('browser/passwords/delete', { id: saved.id })).toEqual({ deleted: true })
      expect(await host.handle('browser/passwords/list', {})).toEqual([])
    } finally {
      host.dispose()
    }
  })

  it('reads a 0.11 history file left in the shared browser data directory', async () => {
    const base = await tempDir('aws-workbench-history-reuse-')
    const root = join(base, 'home')
    await fs.mkdir(root, { recursive: true })
    const dataDir = join(base, 'state', 'browser')
    await fs.mkdir(dataDir, { recursive: true })
    await fs.writeFile(join(dataDir, 'history.json'), JSON.stringify({
      version: 1,
      entries: [{ id: 'kept', url: 'https://example.com/kept', title: 'Kept visit', visitedAt: 1234 }],
    }), 'utf8')
    const host = new WorkbenchHost({
      root,
      home: root,
      stateDir: join(base, 'state'),
      browserVaultKeys: keys(),
    })
    try {
      expect(await host.handle('browser/history/list', {})).toMatchObject([
        { id: 'kept', url: 'https://example.com/kept', title: 'Kept visit' },
      ])
    } finally {
      host.dispose()
    }
  })
})
