import { createHash, randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'

/** Supplies the OS-protected key that encrypts the local password vault. */
export interface BrowserVaultKeyProvider {
  getOrCreate(): Promise<Buffer>
}

interface SecurityResult {
  code: number | null
  stdout: string
  stderr: string
}

const SECURITY = '/usr/bin/security'
const SERVICE = 'Agent Work Studio Local Browser Vault'

function runSecurity(args: string[], input?: string): Promise<SecurityResult> {
  return new Promise((resolveRun) => {
    const child = spawn(SECURITY, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => child.kill('SIGTERM'), 15_000)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { stdout += chunk })
    child.stderr.on('data', (chunk: string) => { stderr += chunk })
    child.once('error', (error) => {
      clearTimeout(timer)
      resolveRun({ code: null, stdout, stderr: `${stderr}${error.message}` })
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      resolveRun({ code, stdout, stderr })
    })
    if (input !== undefined) child.stdin.end(input)
    else child.stdin.end()
  })
}

function decodeKey(text: string): Buffer | null {
  const key = Buffer.from(text.trim(), 'base64')
  return key.length === 32 ? key : null
}

/**
 * macOS: keep only a random vault key in the login Keychain. The passwords
 * themselves are encrypted locally with that key. The security CLI prompts on
 * stdin for creation, avoiding a key argument in `ps` output.
 */
export class MacKeychainVaultKeyProvider implements BrowserVaultKeyProvider {
  private readonly account: string
  private key: Buffer | null = null
  private pending: Promise<Buffer> | null = null

  constructor(stateDir: string) {
    this.account = createHash('sha256').update(resolve(stateDir)).digest('hex').slice(0, 24)
  }

  getOrCreate(): Promise<Buffer> {
    if (this.key) return Promise.resolve(this.key)
    if (!this.pending) {
      this.pending = this.loadOrCreate().then((key) => {
        this.key = key
        return key
      }).finally(() => { this.pending = null })
    }
    return this.pending
  }

  private async find(): Promise<SecurityResult> {
    return runSecurity([
      'find-generic-password',
      '-a', this.account,
      '-s', SERVICE,
      '-w',
    ])
  }

  private async loadOrCreate(): Promise<Buffer> {
    const found = await this.find()
    if (found.code === 0) {
      const key = decodeKey(found.stdout)
      if (!key) throw new Error('Keychain 中的浏览器密码库密钥格式无效。')
      return key
    }
    if (!/could not be found|could not be found in the keychain|The specified item could not be found/i.test(found.stderr)) {
      throw new Error(`无法读取系统 Keychain 中的浏览器密码库密钥：${found.stderr.trim() || '未知错误'}`)
    }

    const secret = randomBytes(32).toString('base64')
    const added = await runSecurity([
      'add-generic-password',
      '-a', this.account,
      '-s', SERVICE,
      '-w',
    ], `${secret}\n${secret}\n`)
    if (added.code !== 0) {
      // A concurrent item is acceptable; confirm that it can be read before
      // replacing a previously undetected existing vault key.
      const reread = await this.find()
      if (reread.code === 0) {
        const key = decodeKey(reread.stdout)
        if (key) return key
      }
      throw new Error(`无法在系统 Keychain 中创建浏览器密码库密钥：${added.stderr.trim() || '未知错误'}`)
    }
    const verified = await this.find()
    const key = verified.code === 0 ? decodeKey(verified.stdout) : null
    if (!key) {
      const detail = (verified.stderr || added.stderr).trim()
      throw new Error(`无法读回系统 Keychain 中的浏览器密码库密钥${detail ? `：${detail}` : '。'}`)
    }
    return key
  }
}

/** Explicitly refuses an unprotected fallback on platforms not implemented yet. */
export class UnavailableVaultKeyProvider implements BrowserVaultKeyProvider {
  async getOrCreate(): Promise<Buffer> {
    throw new Error('当前平台尚未接入系统密钥保护；浏览器密码库暂不可用。')
  }
}

export function defaultBrowserVaultKeyProvider(stateDir: string): BrowserVaultKeyProvider {
  if (process.platform === 'darwin') return new MacKeychainVaultKeyProvider(stateDir)
  return new UnavailableVaultKeyProvider()
}
