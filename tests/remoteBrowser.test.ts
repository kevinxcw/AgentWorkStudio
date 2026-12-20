import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BrowserProfileStore } from '../src/host/browserStore'
import { findBrowserExecutable } from '../src/host/remoteBrowser'
import { browserCredentialOrigin } from '../src/shared/browser'

const cleanup: string[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((path) => fs.rm(path, { recursive: true, force: true })))
})

const keys = (byte = 7) => ({ getOrCreate: async () => Buffer.alloc(32, byte) })

describe('local browser profile data', () => {
  it('keeps only HTTPS or loopback origins for credential matching', () => {
    expect(browserCredentialOrigin('https://example.com:8443/login')).toBe('https://example.com:8443')
    expect(browserCredentialOrigin('http://localhost:3000/a')).toBe('http://localhost:3000')
    expect(browserCredentialOrigin('http://127.0.0.1:8765/test')).toBe('http://127.0.0.1:8765')
    expect(browserCredentialOrigin('http://example.com/')).toBeNull()
    expect(browserCredentialOrigin('https://user:pass@example.com/')).toBeNull()
    expect(browserCredentialOrigin('file:///tmp/login')).toBeNull()
  })

  it('records, searches, updates and clears local history', async () => {
    const directory = await fs.mkdtemp(join(tmpdir(), 'aws-browser-history-'))
    cleanup.push(directory)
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

  it('encrypts saved passwords on disk and only reveals them explicitly', async () => {
    const directory = await fs.mkdtemp(join(tmpdir(), 'aws-browser-vault-'))
    cleanup.push(directory)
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
    const directory = await fs.mkdtemp(join(tmpdir(), 'aws-browser-vault-key-'))
    cleanup.push(directory)
    const writer = new BrowserProfileStore(directory, keys(1))
    await writer.saveCredential({ origin: 'https://example.com', username: 'alice', password: 'secret' })
    await writer.flush()
    const before = await fs.readFile(join(directory, 'credentials.gcm.json'), 'utf8')
    const reader = new BrowserProfileStore(directory, keys(2))
    await expect(reader.listCredentials()).rejects.toThrow('无法解密本地密码库')
    expect(await fs.readFile(join(directory, 'credentials.gcm.json'), 'utf8')).toBe(before)
  })
})

describe('browser engine selection', () => {
  it('honours an explicit executable and can fall back to a system Chromium path', async () => {
    const directory = await fs.mkdtemp(join(tmpdir(), 'aws-browser-engine-'))
    cleanup.push(directory)
    const executable = join(directory, 'custom-chromium')
    await fs.writeFile(executable, 'placeholder')
    expect(findBrowserExecutable('linux', { AWS_BROWSER_EXECUTABLE: executable })).toEqual({
      path: executable,
      label: 'Chromium',
    })
  })
})
