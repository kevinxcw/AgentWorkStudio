import { promises as fs } from 'node:fs'
import type { Dirent } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import type { FileEntry, FileReadResult, ImageReadResult, PathStatResult } from '../shared/types.js'
import { imageMimeForPath } from '../shared/fileKinds.js'
import { expandHomePath } from '../shared/paths.js'

const MAX_TEXT_BYTES = 5 * 1024 * 1024
const MAX_IMAGE_BYTES = 32 * 1024 * 1024
const BINARY_SNIFF_BYTES = 8192

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Filesystem facade for user-chosen workbench directories. New windows send
 * absolute paths (optionally `~`-prefixed), so the facade intentionally allows
 * directories outside the DSH workspace; access is bounded by the normal OS
 * permissions of the DSH process. Relative inputs remain relative to the
 * supplied fallback root for compatibility with older callers.
 */
export class WorkbenchFiles {
  readonly root: string
  readonly home: string

  constructor(root: string, home: string = homedir()) {
    this.root = resolve(root)
    this.home = resolve(home)
  }

  private requestedPath(value: unknown): string {
    if (typeof value !== 'string' || value.includes('\0') || !value.trim()) {
      throw new Error('无效的文件路径。')
    }
    const input = value.trim()
    const expanded = expandHomePath(input, this.home)
    if (expanded) return expanded
    if (isAbsolute(input)) return resolve(input)
    return resolve(this.root, input)
  }

  /** Resolve an existing regular file for another read-only Host service. */
  async resolveExistingFile(value: unknown): Promise<{
    target: string
    size: number
    mtimeMs: number
  }> {
    const target = await fs.realpath(this.requestedPath(value))
    const info = await fs.stat(target)
    if (!info.isFile()) throw new Error('这不是一个普通文件。')
    return { target, size: info.size, mtimeMs: info.mtimeMs }
  }

  async listDir(path: unknown): Promise<FileEntry[]> {
    const target = await fs.realpath(this.requestedPath(path))
    const info = await fs.stat(target)
    if (!info.isDirectory()) throw new Error('这不是一个目录。')
    const entries: Dirent[] = await fs.readdir(target, { withFileTypes: true })
    const mapped: FileEntry[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isFile()) continue
      mapped.push({
        name: entry.name,
        path: resolve(join(target, entry.name)),
        kind: entry.isDirectory() ? 'directory' : 'file',
        hidden: entry.name.startsWith('.'),
      })
    }
    mapped.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1
      return a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' })
    })
    return mapped
  }

  async statPath(path: unknown): Promise<PathStatResult> {
    const target = await fs.realpath(this.requestedPath(path))
    const info = await fs.stat(target)
    return {
      path: target,
      kind: info.isDirectory() ? 'directory' : 'file',
      size: info.size,
      mtimeMs: info.mtimeMs,
    }
  }

  async readFile(path: unknown): Promise<FileReadResult> {
    const target = await fs.realpath(this.requestedPath(path))
    const info = await fs.stat(target)
    if (!info.isFile()) throw new Error('这不是一个普通文件。')
    if (info.size > MAX_TEXT_BYTES) throw new Error('文件超过 5 MB，文本编辑器暂不打开。')
    const data = await fs.readFile(target)
    if (data.subarray(0, Math.min(data.length, BINARY_SNIFF_BYTES)).includes(0)) {
      throw new Error('文件看起来是二进制文件，不能用文本编辑器打开。')
    }
    return { content: data.toString('utf8'), size: info.size, mtimeMs: info.mtimeMs }
  }

  async writeFile(path: unknown, content: unknown): Promise<{ mtimeMs: number }> {
    if (typeof content !== 'string') throw new Error('文件内容必须是文本。')
    if (Buffer.byteLength(content, 'utf8') > MAX_TEXT_BYTES) {
      throw new Error('文件超过 5 MB，文本编辑器暂不保存。')
    }
    const requested = this.requestedPath(path)
    let target = requested
    try {
      const existing = await fs.stat(requested)
      if (existing.isDirectory()) throw new Error('目标是一个目录，不是文件。')
      target = await fs.realpath(requested)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      target = join(await fs.realpath(dirname(requested)), basename(requested))
    }
    await fs.writeFile(target, content, 'utf8')
    const info = await fs.stat(target)
    return { mtimeMs: info.mtimeMs }
  }

  /**
   * Read an image for a read-only viewer or a Markdown preview. Bytes are sent
   * as base64 through the authenticated JSON route instead of exposing local
   * filesystem URLs to the renderer. The MIME type is derived from the
   * whitelisted extension; the Host never invokes a decoder or executes SVG.
   */
  async readImage(path: unknown): Promise<ImageReadResult> {
    const target = await fs.realpath(this.requestedPath(path))
    const info = await fs.stat(target)
    if (!info.isFile()) throw new Error('这不是一个普通文件。')
    const mime = imageMimeForPath(target)
    if (!mime) throw new Error('不支持的图片格式。')
    if (info.size > MAX_IMAGE_BYTES) throw new Error('图片超过 32 MB，暂不显示。')
    const data = await fs.readFile(target)
    return {
      base64: data.toString('base64'),
      mime,
      size: info.size,
      mtimeMs: info.mtimeMs,
    }
  }
}

export function formatHostError(error: unknown): string {
  return messageOf(error)
}
