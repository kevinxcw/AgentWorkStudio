import { promises as fs } from 'node:fs'
import type { Dirent } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { FileEntry, FileReadResult } from '../shared/types.js'

const MAX_TEXT_BYTES = 5 * 1024 * 1024
const BINARY_SNIFF_BYTES = 8192

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Filesystem facade for the user-level Workbench. Every operation resolves
 * against one home-like root and rejects both lexical escapes and symlinks
 * whose real target lies outside it.
 */
export class WorkbenchFiles {
  readonly root: string

  constructor(root: string) {
    this.root = resolve(root)
  }

  private async realRoot(): Promise<string> {
    return fs.realpath(this.root)
  }

  private async resolveExisting(relativePath: unknown): Promise<{ root: string; target: string }> {
    if (typeof relativePath !== 'string' || relativePath.includes('\0')) {
      throw new Error('无效的文件路径。')
    }
    if (isAbsolute(relativePath)) throw new Error('路径必须是相对于用户目录的路径。')
    const root = await this.realRoot()
    const requested = resolve(root, relativePath || '.')
    if (!isInside(root, requested)) throw new Error('路径超出了用户目录。')
    const target = await fs.realpath(requested)
    if (!isInside(root, target)) throw new Error('该路径通过符号链接指向用户目录之外。')
    return { root, target }
  }

  private async resolveWritable(
    relativePath: unknown,
  ): Promise<{ root: string; target: string; existed: boolean }> {
    if (typeof relativePath !== 'string' || relativePath.includes('\0') || !relativePath.trim()) {
      throw new Error('无效的文件路径。')
    }
    if (isAbsolute(relativePath)) throw new Error('路径必须是相对于用户目录的路径。')
    const root = await this.realRoot()
    const requested = resolve(root, relativePath)
    if (!isInside(root, requested) || requested === root) throw new Error('路径超出了用户目录。')

    let existed = true
    let target = requested
    let linkInfo: Awaited<ReturnType<typeof fs.lstat>> | undefined
    try {
      linkInfo = await fs.lstat(requested)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      existed = false
    }
    if (!existed) {
      const parent = await fs.realpath(dirname(requested))
      if (!isInside(root, parent)) throw new Error('目标目录不在用户目录内。')
      target = join(parent, basename(requested))
    } else if (linkInfo?.isSymbolicLink()) {
      // A dangling link cannot be shown to stay inside the root; reject it
      // instead of letting fs.writeFile follow it somewhere else.
      try {
        target = await fs.realpath(requested)
      } catch {
        throw new Error('符号链接目标不存在，无法确认它仍在用户目录内。')
      }
      if (!isInside(root, target)) throw new Error('该路径通过符号链接指向用户目录之外。')
      const info = await fs.stat(target)
      if (info.isDirectory()) throw new Error('目标是一个目录，不是文件。')
    } else {
      target = await fs.realpath(requested)
      if (!isInside(root, target)) throw new Error('路径超出了用户目录。')
      const info = await fs.stat(target)
      if (info.isDirectory()) throw new Error('目标是一个目录，不是文件。')
    }
    return { root, target, existed }
  }

  async listDir(relativePath: unknown): Promise<FileEntry[]> {
    const { root, target } = await this.resolveExisting(relativePath)
    const info = await fs.stat(target)
    if (!info.isDirectory()) throw new Error('这不是一个目录。')
    const entries: Dirent[] = await fs.readdir(target, { withFileTypes: true })
    const mapped: FileEntry[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isFile()) continue
      const absolute = join(target, entry.name)
      mapped.push({
        name: entry.name,
        path: relative(root, absolute).split(sep).join('/'),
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

  async readFile(relativePath: unknown): Promise<FileReadResult> {
    const { target } = await this.resolveExisting(relativePath)
    const info = await fs.stat(target)
    if (!info.isFile()) throw new Error('这不是一个普通文件。')
    if (info.size > MAX_TEXT_BYTES) throw new Error('文件超过 5 MB，文本编辑器暂不打开。')
    const data = await fs.readFile(target)
    if (data.subarray(0, Math.min(data.length, BINARY_SNIFF_BYTES)).includes(0)) {
      throw new Error('文件看起来是二进制文件，不能用文本编辑器打开。')
    }
    return { content: data.toString('utf8'), size: info.size, mtimeMs: info.mtimeMs }
  }

  async writeFile(relativePath: unknown, content: unknown): Promise<{ mtimeMs: number }> {
    if (typeof content !== 'string') throw new Error('文件内容必须是文本。')
    if (Buffer.byteLength(content, 'utf8') > MAX_TEXT_BYTES) {
      throw new Error('文件超过 5 MB，文本编辑器暂不保存。')
    }
    const { target } = await this.resolveWritable(relativePath)
    await fs.writeFile(target, content, 'utf8')
    const info = await fs.stat(target)
    return { mtimeMs: info.mtimeMs }
  }
}

export function formatHostError(error: unknown): string {
  return messageOf(error)
}
