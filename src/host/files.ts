import { constants as fsConstants, promises as fs } from 'node:fs'
import type { Dirent, Stats } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import type {
  FileEntry,
  FileEntryKind,
  FileOperationResult,
  FileReadResult,
  ImageReadResult,
  PathStatResult,
} from '../shared/types.js'
import { imageMimeForPath } from '../shared/fileKinds.js'
import { expandHomePath } from '../shared/paths.js'
import {
  collisionCandidateName,
  detectFileNamingConvention,
  type CollisionCause,
  type FileNamingConvention,
} from './fileNaming.js'
import { defaultTrashHandler, type TrashHandler } from './trash.js'

const MAX_TEXT_BYTES = 5 * 1024 * 1024
const MAX_IMAGE_BYTES = 32 * 1024 * 1024
const BINARY_SNIFF_BYTES = 8192

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export interface WorkbenchFilesOptions {
  naming?: FileNamingConvention
  platform?: NodeJS.Platform
  /** Test seam; production uses the real OS trash. */
  trash?: TrashHandler
}

function isChineseError(error: unknown): error is Error {
  return error instanceof Error && /[\u3400-\u9fff]/.test(error.message)
}

function fileOperationError(error: unknown, action: string): Error {
  if (isChineseError(error)) return error
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  switch (code) {
    case 'ENOENT':
      return new Error(`${action}失败：项目不存在或已被移动。`)
    case 'EACCES':
    case 'EPERM':
      return new Error(`${action}失败：没有操作这个位置的权限。`)
    case 'EROFS':
      return new Error(`${action}失败：目标位置是只读的。`)
    case 'ENOSPC':
      return new Error(`${action}失败：磁盘空间不足。`)
    case 'ENAMETOOLONG':
      return new Error(`${action}失败：名称过长，请缩短名称。`)
    case 'EBUSY':
      return new Error(`${action}失败：项目正被其他程序使用。`)
    case 'ENOTEMPTY':
      return new Error(`${action}失败：文件夹不为空。`)
    default:
      return new Error(`${action}失败：${messageOf(error)}`)
  }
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
  private readonly platform: NodeJS.Platform
  private readonly naming: FileNamingConvention
  private readonly trash: TrashHandler
  /** Serialize namespaced mutations so conflict checks and writes cannot race each other. */
  private mutationQueue: Promise<void> = Promise.resolve()
  /**
   * Source paths retired by rename/move/delete. A save request already in
   * flight with an old closure must not recreate a moved/deleted path; save queued
   * behind the mutation sees this guard and fails cleanly instead.
   */
  private readonly retiredPaths = new Set<string>()

  constructor(root: string, home: string = homedir(), options: WorkbenchFilesOptions = {}) {
    this.root = resolve(root)
    this.home = resolve(home)
    this.platform = options.platform ?? process.platform
    this.naming = options.naming ?? detectFileNamingConvention(this.platform)
    this.trash = options.trash ?? defaultTrashHandler(this.home, this.naming)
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

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.mutationQueue.then(operation, operation)
    this.mutationQueue = result.then(() => undefined, () => undefined)
    return result
  }

  private async exists(path: string): Promise<boolean> {
    try {
      await fs.lstat(path)
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  }

  private kindOf(info: Stats): FileEntryKind {
    if (info.isDirectory()) return 'directory'
    if (info.isFile()) return 'file'
    throw new Error('只支持普通文件和文件夹。')
  }

  private validateName(value: unknown): string {
    if (typeof value !== 'string') throw new Error('名称无效。')
    const name = value.trim()
    if (!name) throw new Error('名称不能为空。')
    if (name === '.' || name === '..' || name.includes('/') || name.includes('\\')
      || name.includes('\0')) {
      throw new Error('名称不能包含路径分隔符，也不能是 “.” 或 “..”。')
    }
    if (this.platform === 'win32') {
      if (/[<>:"|?*\u0000-\u001f]/.test(name) || /[ .]$/.test(name)) {
        throw new Error('名称包含 Windows 不允许的字符，或以空格、句点结尾。')
      }
      if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
        throw new Error('这是 Windows 保留的设备名称，请换一个名称。')
      }
    }
    if (Buffer.byteLength(name, 'utf8') > 255) {
      throw new Error('名称过长，请控制在 255 个字节以内。')
    }
    return name
  }

  private async resolveMutationSource(value: unknown): Promise<{
    path: string
    parent: string
    kind: FileEntryKind
  }> {
    // Canonicalize only the parent. The final component must stay un-followed
    // so mutating a symlink never renames/copies/deletes its outside target.
    const requested = this.requestedPath(value)
    const parent = await fs.realpath(dirname(requested))
    const target = join(parent, basename(requested))
    const info = await fs.lstat(target)
    if (info.isSymbolicLink()) throw new Error('不支持对符号链接本身进行此操作。')
    return { path: target, parent, kind: this.kindOf(info) }
  }

  private async resolveDirectory(value: unknown): Promise<string> {
    const target = await fs.realpath(this.requestedPath(value))
    const info = await fs.stat(target)
    if (!info.isDirectory()) throw new Error('目标位置不是文件夹。')
    return target
  }

  private async conflictAt(target: string, name: string): Promise<FileOperationResult> {
    const info = await fs.lstat(target)
    return {
      status: 'conflict',
      path: target,
      name,
      kind: info.isDirectory() ? 'directory' : 'file',
    }
  }

  private async uniqueTarget(
    parent: string,
    desiredName: string,
    kind: FileEntryKind,
    cause: CollisionCause,
    reserve = false,
  ): Promise<string> {
    for (let attempt = 0; attempt < 10_000; attempt++) {
      const name = collisionCandidateName(desiredName, kind, this.naming, cause, attempt)
      if (Buffer.byteLength(name, 'utf8') > 255) {
        throw new Error('原名称过长，无法自动生成不冲突的名称；请先缩短名称。')
      }
      const candidate = join(parent, name)
      if (reserve) {
        try {
          await this.reserveTarget(candidate, kind)
          return candidate
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
          throw error
        }
      }
      if (!(await this.exists(candidate))) return candidate
    }
    throw new Error('同名项目过多，无法生成不冲突的名称。')
  }

  /** Atomically claim a not-yet-existing destination so rename never replaces a newly appeared file. */
  private async reserveTarget(target: string, kind: FileEntryKind): Promise<void> {
    if (kind === 'file') {
      const handle = await fs.open(target, 'wx')
      await handle.close()
    } else {
      await fs.mkdir(target)
    }
  }

  private async removeReservation(target: string, kind: FileEntryKind): Promise<void> {
    try {
      if (kind === 'file') await fs.unlink(target)
      else await fs.rmdir(target)
    } catch {
      // Best-effort rollback of our own empty placeholder only.
    }
  }

  private retireSource(path: string, target?: string): void {
    this.retiredPaths.add(path)
    if (target) this.retiredPaths.delete(target)
  }

  private async copyNode(
    source: string,
    destination: string,
    rootCreated: () => void,
  ): Promise<void> {
    const info = await fs.lstat(source)
    if (info.isSymbolicLink()) {
      await fs.symlink(await fs.readlink(source), destination)
      return
    }
    if (info.isFile()) {
      await fs.copyFile(source, destination, fsConstants.COPYFILE_EXCL)
      rootCreated()
      return
    }
    if (!info.isDirectory()) throw new Error('只支持复制普通文件和文件夹。')
    await fs.mkdir(destination)
    rootCreated()
    const entries = await fs.readdir(source, { withFileTypes: true })
    for (const entry of entries) {
      await this.copyNode(join(source, entry.name), join(destination, entry.name), () => undefined)
    }
  }

  private async copyWithCleanup(source: string, destination: string): Promise<void> {
    let rootCreated = false
    try {
      await this.copyNode(source, destination, () => {
        rootCreated = true
      })
    } catch (error) {
      if (rootCreated) await fs.rm(destination, { recursive: true, force: true }).catch(() => undefined)
      throw fileOperationError(error, '复制')
    }
  }

  /** Create an empty file or a directory without replacing an existing name. */
  async createEntry(
    parentPath: unknown,
    nameInput: unknown,
    kind: FileEntryKind,
    resolveConflict = false,
  ): Promise<FileOperationResult> {
    if (kind !== 'file' && kind !== 'directory') throw new Error('新建项目的类型无效。')
    return this.enqueue(async () => {
      try {
        const parent = await this.resolveDirectory(parentPath)
        const name = this.validateName(nameInput)
        let target = join(parent, name)
        if (await this.exists(target)) {
          if (!resolveConflict) return this.conflictAt(target, name)
          target = await this.uniqueTarget(parent, name, kind, 'copy')
        }
        try {
          if (kind === 'file') {
            const handle = await fs.open(target, 'wx')
            await handle.close()
          } else {
            await fs.mkdir(target)
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
            if (!resolveConflict) return this.conflictAt(target, name)
            throw new Error('同名项目刚刚出现，请重试。')
          }
          throw error
        }
        this.retiredPaths.delete(target)
        return { status: 'done', path: target, kind }
      } catch (error) {
        throw fileOperationError(error, '新建')
      }
    })
  }

  /** Rename in place, keeping the extension in a host-generated collision name. */
  async renameEntry(
    sourcePath: unknown,
    newNameInput: unknown,
    resolveConflict = false,
  ): Promise<FileOperationResult> {
    return this.enqueue(async () => {
      try {
        const source = await this.resolveMutationSource(sourcePath)
        const name = this.validateName(newNameInput)
        let target = join(source.parent, name)
        if (target === source.path) {
          return { status: 'done', path: source.path, kind: source.kind, previousPath: source.path }
        }
        let reserved = false
        if (await this.exists(target)) {
          const targetInfo = await fs.lstat(target)
          const sourceInfo = await fs.lstat(source.path)
          // Case-only renames are not collisions on a case-insensitive volume.
          // A hard link at another spelling is still a different directory
          // entry and must remain a conflict, never a fake in-place rename.
          const sameEntry = targetInfo.dev === sourceInfo.dev
            && targetInfo.ino === sourceInfo.ino
            && source.path.toLowerCase() === target.toLowerCase()
          if (!sameEntry) {
            if (!resolveConflict) return this.conflictAt(target, name)
            target = await this.uniqueTarget(source.parent, name, source.kind, 'rename', true)
            reserved = true
          }
        } else {
          try {
            await this.reserveTarget(target, source.kind)
            reserved = true
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
            if (!resolveConflict) return this.conflictAt(target, name)
            target = await this.uniqueTarget(source.parent, name, source.kind, 'rename', true)
            reserved = true
          }
        }
        try {
          await fs.rename(source.path, target)
        } catch (error) {
          if (reserved) await this.removeReservation(target, source.kind)
          throw error
        }
        this.retireSource(source.path, target)
        return { status: 'done', path: target, kind: source.kind, previousPath: source.path }
      } catch (error) {
        throw fileOperationError(error, '重命名')
      }
    })
  }

  /** Recursively copy one file/folder; never follows symlinks inside a folder. */
  async copyEntry(
    sourcePath: unknown,
    targetDirectory: unknown,
    resolveConflict = false,
  ): Promise<FileOperationResult> {
    return this.enqueue(async () => {
      try {
        const source = await this.resolveMutationSource(sourcePath)
        const parent = await this.resolveDirectory(targetDirectory)
        if (source.kind === 'directory'
          && (parent === source.path || parent.startsWith(`${source.path}/`))) {
          throw new Error('不能把文件夹复制到它自身或它的子目录中。')
        }
        const name = basename(source.path)
        let target = join(parent, name)
        if (await this.exists(target)) {
          // Same-folder paste is the platform's normal "make another copy"
          // action: Finder/Explorer pick a fresh suffix immediately instead of
          // asking to replace the source item. Different folders still ask.
          const sameDirectory = parent === dirname(source.path)
          if (!resolveConflict && !sameDirectory) return this.conflictAt(target, name)
          target = await this.uniqueTarget(parent, name, source.kind, 'copy')
        }
        await this.copyWithCleanup(source.path, target)
        this.retiredPaths.delete(target)
        return { status: 'done', path: target, kind: source.kind }
      } catch (error) {
        throw fileOperationError(error, '复制')
      }
    })
  }

  /** Move by rename on one volume; a verified copy+remove fallback handles EXDEV. */
  async moveEntry(
    sourcePath: unknown,
    targetDirectory: unknown,
    resolveConflict = false,
  ): Promise<FileOperationResult> {
    return this.enqueue(async () => {
      try {
        const source = await this.resolveMutationSource(sourcePath)
        const parent = await this.resolveDirectory(targetDirectory)
        if (source.kind === 'directory'
          && (parent === source.path || parent.startsWith(`${source.path}/`))) {
          throw new Error('不能把文件夹移动到它自身或它的子目录中。')
        }
        const name = basename(source.path)
        let target = join(parent, name)
        if (target === source.path) {
          return { status: 'done', path: source.path, kind: source.kind, previousPath: source.path }
        }
        let reserved = false
        if (await this.exists(target)) {
          if (!resolveConflict) return this.conflictAt(target, name)
          target = await this.uniqueTarget(parent, name, source.kind, 'move', true)
          reserved = true
        } else {
          try {
            await this.reserveTarget(target, source.kind)
            reserved = true
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
            if (!resolveConflict) return this.conflictAt(target, name)
            target = await this.uniqueTarget(parent, name, source.kind, 'move', true)
            reserved = true
          }
        }
        try {
          await fs.rename(source.path, target)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EXDEV') {
            if (reserved) await this.removeReservation(target, source.kind)
            throw error
          }
          if (reserved) await this.removeReservation(target, source.kind)
          await this.copyWithCleanup(source.path, target)
          try {
            await fs.rm(source.path, { recursive: true, force: true })
          } catch (removeError) {
            throw new Error(
              `项目已复制到“${target}”，但无法移除原位置：${messageOf(removeError)}`,
            )
          }
        }
        this.retireSource(source.path, target)
        return { status: 'done', path: target, kind: source.kind, previousPath: source.path }
      } catch (error) {
        throw fileOperationError(error, '移动')
      }
    })
  }

  /** Move to the real OS trash. Never falls back to permanent deletion. */
  async deleteEntry(sourcePath: unknown): Promise<FileOperationResult> {
    return this.enqueue(async () => {
      const source = await this.resolveMutationSource(sourcePath).catch((error) => {
        throw fileOperationError(error, '删除')
      })
      try {
        await this.trash(source.path)
        this.retireSource(source.path)
      } catch (error) {
        throw fileOperationError(error, '移到废纸篓')
      }
      return { status: 'done', path: source.path, kind: 'removed' }
    })
  }

  /**
   * Locate a note by basename inside a bounded workspace tree. This supports
   * Obsidian-style `[[Note]]` links without indexing the whole home directory
   * or following symlinks. Hidden/tool directories are skipped.
   */
  async findWikiFile(rootValue: unknown, nameValue: unknown): Promise<string | null> {
    if (typeof nameValue !== 'string' || !nameValue.trim()) throw new Error('缺少要查找的文件名。')
    const name = nameValue.trim()
    if (name.includes('/') || name.includes('\\') || name.includes('\0')) {
      throw new Error('只能按文件名查找链接目标。')
    }
    const root = await fs.realpath(this.requestedPath(rootValue))
    const rootInfo = await fs.stat(root)
    if (!rootInfo.isDirectory()) throw new Error('查找根路径不是目录。')
    const skip = new Set(['.git', 'node_modules', 'dist', 'out', 'build', '.next', '.cache'])
    const queue: Array<{ directory: string; depth: number }> = [{ directory: root, depth: 0 }]
    let visitedDirectories = 0
    let visitedEntries = 0
    while (queue.length > 0 && visitedDirectories < 3000 && visitedEntries < 60000) {
      const current = queue.shift()!
      if (current.depth > 12) continue
      visitedDirectories++
      let entries: Dirent[]
      try {
        entries = await fs.readdir(current.directory, { withFileTypes: true })
      } catch {
        continue
      }
      entries.sort((left, right) => left.name.localeCompare(right.name, 'en'))
      for (const entry of entries) {
        visitedEntries++
        if (visitedEntries > 60000) break
        if (entry.isFile() && entry.name === name) {
          return join(current.directory, entry.name)
        }
        if (
          entry.isDirectory()
          && !entry.name.startsWith('.')
          && !skip.has(entry.name)
          && entry.name !== 'Library'
        ) {
          queue.push({ directory: join(current.directory, entry.name), depth: current.depth + 1 })
        }
      }
    }
    return null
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
    // Opening a freshly recreated external path again makes it a current file;
    // stale saves retired by our own rename/move/delete stay blocked by then.
    this.retiredPaths.delete(target)
    return { content: data.toString('utf8'), size: info.size, mtimeMs: info.mtimeMs }
  }

  async writeFile(path: unknown, content: unknown): Promise<{ mtimeMs: number }> {
    if (typeof content !== 'string') throw new Error('文件内容必须是文本。')
    if (Buffer.byteLength(content, 'utf8') > MAX_TEXT_BYTES) {
      throw new Error('文件超过 5 MB，文本编辑器暂不保存。')
    }
    return this.enqueue(async () => {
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
      if (this.retiredPaths.has(requested) || this.retiredPaths.has(target)) {
        throw new Error('原路径已移动或删除，请重新打开文件后再保存。')
      }
      await fs.writeFile(target, content, 'utf8')
      const info = await fs.stat(target)
      return { mtimeMs: info.mtimeMs }
    })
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
