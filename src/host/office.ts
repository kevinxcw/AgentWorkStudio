import { constants as fsConstants, promises as fs } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'

const SOFFICE_NAMES = process.platform === 'win32'
  ? ['soffice.exe', 'soffice.com']
  : ['soffice', 'libreoffice']

async function isExecutable(path: string): Promise<boolean> {
  try {
    await fs.access(path, fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

async function findSoffice(explicitPath?: string): Promise<string | null> {
  const configured = explicitPath
    ?? process.env.AGENT_WORK_STUDIO_SOFFICE
    ?? process.env.LIBREOFFICE_PATH
  // An explicit setting is authoritative: it can pin a non-default install or
  // deliberately disable conversion in tests.
  if (configured && configured.trim().length > 0) {
    return await isExecutable(configured) ? configured : null
  }

  const home = homedir()
  const absoluteCandidates = process.platform === 'darwin'
    ? [
        '/Applications/LibreOffice.app/Contents/MacOS/soffice',
        join(home, 'Applications/LibreOffice.app/Contents/MacOS/soffice'),
      ]
    : process.platform === 'win32'
      ? [
          join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'LibreOffice', 'program', 'soffice.exe'),
          join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'LibreOffice', 'program', 'soffice.exe'),
        ]
      : [
          '/usr/bin/soffice',
          '/usr/bin/libreoffice',
          '/usr/local/bin/soffice',
          '/usr/local/bin/libreoffice',
          '/snap/bin/libreoffice',
        ]
  for (const candidate of absoluteCandidates) {
    if (await isExecutable(candidate)) return candidate
  }

  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    if (!directory) continue
    for (const name of SOFFICE_NAMES) {
      const candidate = join(directory, name)
      if (await isExecutable(candidate)) return candidate
    }
  }
  return null
}

export interface OfficeConverterOptions {
  sofficePath?: string
  timeoutMs?: number
  tempRoot?: string
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function xmlPath(path: string): string {
  return path
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/**
 * Convert an already validated DOCX/PPTX copy to PDF with a local LibreOffice.
 * The original is never opened by the office process, every conversion gets
 * its own temporary directory/profile, and no bytes leave the machine.
 */
export class OfficeConverter {
  readonly sofficePath?: string
  readonly timeoutMs: number
  readonly tempRoot: string

  constructor(options: OfficeConverterOptions = {}) {
    this.sofficePath = options.sofficePath
    this.timeoutMs = options.timeoutMs ?? 90_000
    this.tempRoot = options.tempRoot ?? join(tmpdir(), 'agent-work-studio-office')
  }

  async isAvailable(): Promise<boolean> {
    return (await findSoffice(this.sofficePath)) !== null
  }

  async convertToPdf(sourcePath: string): Promise<Buffer> {
    const soffice = await findSoffice(this.sofficePath)
    if (!soffice) {
      throw new Error(
        '未找到本机 LibreOffice。DOCX/PPTX 的只读预览需要在“应用程序”中安装 LibreOffice；'
        + 'PDF 与 XLSX 查看不受影响。',
      )
    }

    await fs.mkdir(this.tempRoot, { recursive: true })
    const workDir = await fs.mkdtemp(join(this.tempRoot, 'job-'))
    const profileDir = join(workDir, 'profile')
    const outDir = join(workDir, 'out')
    try {
      await fs.mkdir(outDir, { recursive: true })
      const childEnv: NodeJS.ProcessEnv = { ...process.env }
      if (process.platform === 'darwin') {
        // Homebrew's LibreOffice 26.x ships without a usable Fontconfig cache
        // path on a fresh profile, so it silently loses every system CJK font.
        // Point its bundled Fontconfig at the real macOS font directories.
        const resolvedSoffice = await fs.realpath(soffice).catch(() => soffice)
        const bundledFonts = join(dirname(resolvedSoffice), '..', 'Resources', 'fonts', 'truetype')
        const fontCacheDir = join(this.tempRoot, 'fontcache')
        await fs.mkdir(fontCacheDir, { recursive: true })
        const directories = [
          '/System/Library/Fonts',
          '/System/Library/Fonts/Supplemental',
          '/Library/Fonts',
          join(homedir(), 'Library', 'Fonts'),
          bundledFonts,
        ]
        const fontConfig = [
          '<?xml version="1.0"?>',
          '<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">',
          '<fontconfig>',
          ...directories.map((directory) => `  <dir>${xmlPath(directory)}</dir>`),
          `  <cachedir>${xmlPath(fontCacheDir)}</cachedir>`,
          '  <config><rescan><int>0</int></rescan></config>',
          '</fontconfig>',
        ].join('\n')
        const fontConfigFile = join(workDir, 'fontconfig.conf')
        await fs.writeFile(fontConfigFile, fontConfig, 'utf8')
        childEnv.FONTCONFIG_FILE = fontConfigFile
      }
      const sourceName = `source${extname(sourcePath).toLowerCase()}`
      const sourceCopy = join(workDir, sourceName)
      await fs.copyFile(sourcePath, sourceCopy)
      const args = [
        '--headless',
        '--norestore',
        '--invisible',
        '--nodefault',
        '--nolockcheck',
        '--nologo',
        `-env:UserInstallation=${pathToFileURL(profileDir).href}`,
        '--convert-to',
        'pdf',
        '--outdir',
        outDir,
        sourceCopy,
      ]

      const child = spawn(soffice, args, {
        env: childEnv,
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
      })
      let stderr = ''
      let timedOut = false
      child.stderr?.setEncoding('utf8')
      child.stderr?.on('data', (chunk: string) => {
        if (stderr.length < 4000) stderr += chunk.slice(0, 4000 - stderr.length)
      })
      const timer = setTimeout(() => {
        timedOut = true
        child.kill('SIGKILL')
      }, this.timeoutMs)
      const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
        child.once('error', reject)
        child.once('close', (code, signal) => resolve({ code, signal }))
      }).finally(() => clearTimeout(timer))
      if (timedOut) throw new Error('LibreOffice 转换超时，文档可能过大或结构异常。')
      if (exit.code !== 0) {
        const detail = stderr.trim().split('\n').slice(-1)[0]
        throw new Error(`LibreOffice 无法转换这个文档${detail ? `：${detail}` : '。'}`)
      }

      const expected = join(outDir, 'source.pdf')
      try {
        return await fs.readFile(expected)
      } catch {
        const candidates = (await fs.readdir(outDir)).filter((name) => name.toLowerCase().endsWith('.pdf'))
        if (candidates.length === 0) throw new Error('LibreOffice 没有生成 PDF 预览。')
        return await fs.readFile(join(outDir, candidates[0]))
      }
    } catch (error) {
      if (error instanceof Error && /LibreOffice|LibreOffice 转换/.test(error.message)) throw error
      throw new Error(`无法准备本机 Office 预览：${errorText(error)}`)
    } finally {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

export function officeExecutableCandidates(): string[] {
  return [
    ...(process.env.AGENT_WORK_STUDIO_SOFFICE ? [process.env.AGENT_WORK_STUDIO_SOFFICE] : []),
    ...(process.platform === 'darwin'
      ? ['/Applications/LibreOffice.app/Contents/MacOS/soffice']
      : process.platform === 'win32'
        ? [join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'LibreOffice', 'program', 'soffice.exe')]
        : ['/usr/bin/soffice', '/usr/bin/libreoffice']),
  ]
}
