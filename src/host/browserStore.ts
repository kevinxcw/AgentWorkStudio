import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { safeBrowserUrl } from '../shared/browserAddress.js'
import {
  browserCredentialOrigin,
  type BrowserCredentialSummary,
  type BrowserHistoryEntry,
} from '../shared/browser.js'
import type { BrowserVaultKeyProvider } from './vaultKey.js'

const HISTORY_LIMIT = 5_000
const VAULT_AAD = Buffer.from('agent-work-studio:browser-vault:v1', 'utf8')

interface HistoryFile {
  version: 1
  entries: BrowserHistoryEntry[]
}

export interface StoredBrowserCredential {
  id: string
  origin: string
  username: string
  password: string
  createdAt: number
  updatedAt: number
}

interface VaultPlain {
  version: 1
  credentials: StoredBrowserCredential[]
}

interface EncryptedVaultFile {
  version: 1
  algorithm: 'aes-256-gcm'
  nonce: string
  tag: string
  ciphertext: string
}

export interface SaveBrowserCredentialInput {
  id?: string
  origin: string
  username: string
  password: string
}

export interface BrowserCredentialSecret extends BrowserCredentialSummary {
  password: string
}

async function atomicWrite(file: string, text: string): Promise<void> {
  const directory = resolve(file, '..')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    await writeFile(temporary, text, { encoding: 'utf8', mode: 0o600 })
    await chmod(temporary, 0o600)
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isHistoryEntry(value: unknown): value is BrowserHistoryEntry {
  if (!isRecord(value)) return false
  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.url === 'string' &&
    safeBrowserUrl(value.url) !== undefined &&
    typeof value.title === 'string' &&
    typeof value.visitedAt === 'number' &&
    Number.isFinite(value.visitedAt)
  )
}

function isStoredCredential(value: unknown): value is StoredBrowserCredential {
  if (!isRecord(value)) return false
  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.origin === 'string' &&
    browserCredentialOrigin(value.origin) === value.origin &&
    typeof value.username === 'string' &&
    typeof value.password === 'string' &&
    typeof value.createdAt === 'number' &&
    typeof value.updatedAt === 'number'
  )
}

function isValidOrigin(value: string): boolean {
  return browserCredentialOrigin(value) === value
}

/**
 * Local browser data owned by the Workbench Host. History is a bounded local
 * JSON list; the password vault is AES-256-GCM ciphertext under an OS-protected
 * key. Neither file ever travels through DSH Session state or model context.
 */
export class BrowserProfileStore {
  readonly directory: string
  readonly historyFile: string
  readonly credentialsFile: string
  private readonly keys: BrowserVaultKeyProvider

  private history: BrowserHistoryEntry[] | null = null
  private historyLoad: Promise<BrowserHistoryEntry[]> | null = null
  private historyWrites: Promise<void> = Promise.resolve()

  private credentials: StoredBrowserCredential[] | null = null
  private vaultKey: Buffer | null = null
  private vaultLoad: Promise<StoredBrowserCredential[]> | null = null
  private vaultWrites: Promise<void> = Promise.resolve()

  constructor(directory: string, keys: BrowserVaultKeyProvider) {
    this.directory = resolve(directory)
    this.historyFile = join(this.directory, 'history.json')
    this.credentialsFile = join(this.directory, 'credentials.gcm.json')
    this.keys = keys
  }

  private async loadHistory(): Promise<BrowserHistoryEntry[]> {
    if (this.history) return this.history
    if (!this.historyLoad) {
      this.historyLoad = (async () => {
        try {
          const raw: unknown = JSON.parse(await readFile(this.historyFile, 'utf8'))
          if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.entries)) {
            throw new Error('history file has an unsupported shape')
          }
          const entries = raw.entries.filter(isHistoryEntry).slice(0, HISTORY_LIMIT)
          this.history = entries
          return entries
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            this.history = []
            return this.history
          }
          console.warn('[agent-work-studio] Could not read browser history:', error instanceof Error ? error.message : error)
          this.history = []
          return this.history
        }
      })().finally(() => { this.historyLoad = null })
    }
    return this.historyLoad
  }

  private persistHistory(snapshot: string): Promise<void> {
    const written = this.historyWrites.catch(() => undefined).then(() => atomicWrite(this.historyFile, snapshot))
    this.historyWrites = written.catch(() => undefined)
    return written
  }

  private async saveHistory(): Promise<void> {
    const entries = this.history ?? []
    await this.persistHistory(JSON.stringify({
      version: 1,
      entries,
    } satisfies HistoryFile))
  }

  /**
   * Record one committed top-level HTTP(S) navigation. Consecutive duplicate
   * URL events inside a short window refresh the same visit instead of
   * flooding history with SPA bookkeeping notifications.
   */
  async recordVisit(rawUrl: string, title = ''): Promise<BrowserHistoryEntry | null> {
    const url = safeBrowserUrl(rawUrl)
    if (!url) return null
    await this.loadHistory()
    const entries = this.history ?? []
    const now = Date.now()
    const first = entries[0]
    if (first && first.url === url && now - first.visitedAt < 1_500) {
      first.visitedAt = now
      if (title) first.title = title.slice(0, 500)
      await this.saveHistory()
      return first
    }
    const entry: BrowserHistoryEntry = { id: randomUUID(), url, title: title.slice(0, 500), visitedAt: now }
    entries.unshift(entry)
    if (entries.length > HISTORY_LIMIT) entries.length = HISTORY_LIMIT
    await this.saveHistory()
    return entry
  }

  async updateVisitTitle(id: string | undefined, title: string): Promise<void> {
    if (!id || !title.trim()) return
    await this.loadHistory()
    const entry = this.history?.find((candidate) => candidate.id === id)
    if (!entry) return
    const nextTitle = title.trim().slice(0, 500)
    if (entry.title === nextTitle) return
    entry.title = nextTitle
    await this.saveHistory()
  }

  async queryHistory(query = '', limit = 500): Promise<BrowserHistoryEntry[]> {
    await this.loadHistory()
    const needle = query.trim().toLocaleLowerCase()
    const maximum = Math.max(1, Math.min(2_000, Number.isFinite(limit) ? Math.floor(limit) : 500))
    return (this.history ?? [])
      .filter((entry) => !needle || entry.title.toLocaleLowerCase().includes(needle) || entry.url.toLocaleLowerCase().includes(needle))
      .slice(0, maximum)
      .map((entry) => ({ ...entry }))
  }

  async deleteHistory(id: string): Promise<boolean> {
    await this.loadHistory()
    const entries = this.history ?? []
    const index = entries.findIndex((entry) => entry.id === id)
    if (index < 0) return false
    entries.splice(index, 1)
    await this.saveHistory()
    return true
  }

  async clearHistory(): Promise<void> {
    await this.loadHistory()
    this.history = []
    await this.saveHistory()
  }

  private decryptVault(raw: unknown, key: Buffer): StoredBrowserCredential[] {
    if (!isRecord(raw) || raw.version !== 1 || raw.algorithm !== 'aes-256-gcm'
      || typeof raw.nonce !== 'string' || typeof raw.tag !== 'string' || typeof raw.ciphertext !== 'string') {
      throw new Error('密码库文件结构无效。')
    }
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(raw.nonce, 'base64'))
      decipher.setAAD(VAULT_AAD)
      decipher.setAuthTag(Buffer.from(raw.tag, 'base64'))
      const plain = Buffer.concat([decipher.update(Buffer.from(raw.ciphertext, 'base64')), decipher.final()])
      const parsed: unknown = JSON.parse(plain.toString('utf8'))
      if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.credentials)
        || !parsed.credentials.every(isStoredCredential)) {
        throw new Error('密码库明文结构无效。')
      }
      return parsed.credentials
    } catch {
      throw new Error('无法解密本地密码库。系统密钥可能已更改；密码库文件尚未被覆盖。')
    }
  }

  private async loadVault(): Promise<StoredBrowserCredential[]> {
    if (this.credentials) return this.credentials
    if (!this.vaultLoad) {
      this.vaultLoad = (async () => {
        let text: string
        try {
          text = await readFile(this.credentialsFile, 'utf8')
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            this.vaultKey = await this.keys.getOrCreate()
            this.credentials = []
            return this.credentials
          }
          throw error
        }
        this.vaultKey = await this.keys.getOrCreate()
        let raw: unknown
        try {
          raw = JSON.parse(text)
        } catch {
          throw new Error('密码库文件不是有效的 JSON；密码库文件尚未被覆盖。')
        }
        this.credentials = this.decryptVault(raw, this.vaultKey)
        return this.credentials
      })().finally(() => { this.vaultLoad = null })
    }
    return this.vaultLoad
  }

  private persistVault(snapshot: string): Promise<void> {
    const written = this.vaultWrites.catch(() => undefined).then(() => atomicWrite(this.credentialsFile, snapshot))
    this.vaultWrites = written.catch(() => undefined)
    return written
  }

  private async saveVault(): Promise<void> {
    const credentials = this.credentials ?? []
    const key = this.vaultKey
    if (!key) throw new Error('本地密码库密钥尚未解锁。')
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(VAULT_AAD)
    const ciphertext = Buffer.concat([
      cipher.update(Buffer.from(JSON.stringify({ version: 1, credentials } satisfies VaultPlain), 'utf8')),
      cipher.final(),
    ])
    const file: EncryptedVaultFile = {
      version: 1,
      algorithm: 'aes-256-gcm',
      nonce: nonce.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    }
    await this.persistVault(JSON.stringify(file))
  }

  private summary(credential: StoredBrowserCredential): BrowserCredentialSummary {
    return {
      id: credential.id,
      origin: credential.origin,
      username: credential.username,
      updatedAt: credential.updatedAt,
    }
  }

  async listCredentials(): Promise<BrowserCredentialSummary[]> {
    const credentials = await this.loadVault()
    return [...credentials].sort((a, b) => b.updatedAt - a.updatedAt).map((credential) => this.summary(credential))
  }

  async saveCredential(input: SaveBrowserCredentialInput): Promise<BrowserCredentialSummary> {
    const origin = input.origin
    if (!isValidOrigin(origin)) throw new Error('密码记录只接受 HTTPS 或本机回环 HTTP 的完整来源。')
    const username = input.username.trim().slice(0, 500)
    if (input.password.length === 0) throw new Error('密码不能为空。')
    if (input.password.length > 16_384) throw new Error('密码过长。')
    const credentials = await this.loadVault()
    const now = Date.now()
    let credential: StoredBrowserCredential | undefined
    if (input.id) {
      credential = credentials.find((candidate) => candidate.id === input.id)
      if (!credential) throw new Error('找不到要更新的密码记录。')
    } else {
      credential = credentials.find((candidate) => candidate.origin === origin && candidate.username === username)
    }
    if (credential) {
      credential.origin = origin
      credential.username = username
      credential.password = input.password
      credential.updatedAt = now
    } else {
      credential = { id: randomUUID(), origin, username, password: input.password, createdAt: now, updatedAt: now }
      credentials.push(credential)
    }
    await this.saveVault()
    return this.summary(credential)
  }

  async revealCredential(id: string): Promise<BrowserCredentialSecret | null> {
    const credentials = await this.loadVault()
    const credential = credentials.find((candidate) => candidate.id === id)
    if (!credential) return null
    return { ...this.summary(credential), password: credential.password }
  }

  async deleteCredential(id: string): Promise<boolean> {
    const credentials = await this.loadVault()
    const index = credentials.findIndex((candidate) => candidate.id === id)
    if (index < 0) return false
    credentials.splice(index, 1)
    await this.saveVault()
    return true
  }

  async clearCredentials(): Promise<void> {
    await this.loadVault()
    this.credentials = []
    await this.saveVault()
  }

  /** Test/plugin-unload flush for the serialized disk queues. */
  async flush(): Promise<void> {
    await this.historyWrites
    await this.vaultWrites
  }
}
