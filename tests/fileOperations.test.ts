import { afterEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { WorkbenchFiles, type WorkbenchFilesOptions } from '../src/host/files'
import {
  collisionCandidateName,
  detectFileNamingConvention,
  splitFileExtension,
} from '../src/host/fileNaming'
import { WorkbenchHost } from '../src/host/workbenchHost'

const MAC_EN = { platform: 'macos', chinese: false } as const
const cleanups: string[] = []

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function fixture(options: WorkbenchFilesOptions = {}) {
  const base = await fs.realpath(await mkdtemp(join(tmpdir(), 'agent-work-studio-operations-')))
  cleanups.push(base)
  const home = join(base, 'home')
  const project = join(home, 'project')
  await fs.mkdir(join(project, 'folder', 'deep'), { recursive: true })
  await fs.mkdir(join(project, 'empty'), { recursive: true })
  await fs.writeFile(join(project, 'alpha.txt'), 'alpha', 'utf8')
  await fs.writeFile(join(project, 'folder', 'inside.md'), '# inside\n', 'utf8')
  await fs.writeFile(join(project, 'folder', 'deep', 'nested.txt'), 'nested', 'utf8')
  const files = new WorkbenchFiles(home, home, {
    naming: MAC_EN,
    ...options,
  })
  return { base, home, project, files }
}

describe('platform collision naming', () => {
  it('keeps extensions and dotfile stems when building unique names', () => {
    expect(splitFileExtension('report.final.pdf', 'file')).toEqual({
      stem: 'report.final',
      extension: '.pdf',
    })
    expect(splitFileExtension('.env', 'file')).toEqual({ stem: '.env', extension: '' })
    expect(splitFileExtension('README', 'file')).toEqual({ stem: 'README', extension: '' })
    expect(splitFileExtension('folder.name', 'directory')).toEqual({
      stem: 'folder.name',
      extension: '',
    })
  })

  it('uses macOS Finder-like copy markers and platform-specific rename sequences', () => {
    expect(collisionCandidateName('report.final.pdf', 'file', MAC_EN, 'copy', 0)).toBe(
      'report.final copy.pdf',
    )
    expect(collisionCandidateName('report.final.pdf', 'file', MAC_EN, 'copy', 1)).toBe(
      'report.final copy 2.pdf',
    )
    expect(collisionCandidateName('Docs', 'directory', MAC_EN, 'rename', 0)).toBe('Docs copy')
    expect(
      collisionCandidateName('report.pdf', 'file', { platform: 'macos', chinese: true }, 'copy', 0),
    ).toBe('report 副本.pdf')
  })

  it('uses Windows copy and collision-number conventions, localized when appropriate', () => {
    const winEn = { platform: 'windows', chinese: false } as const
    const winZh = { platform: 'windows', chinese: true } as const
    expect(collisionCandidateName('report.pdf', 'file', winEn, 'copy', 0)).toBe('report - Copy.pdf')
    expect(collisionCandidateName('report.pdf', 'file', winEn, 'copy', 1)).toBe(
      'report - Copy (2).pdf',
    )
    expect(collisionCandidateName('report.pdf', 'file', winZh, 'copy', 0)).toBe('report - 副本.pdf')
    expect(collisionCandidateName('report.pdf', 'file', winZh, 'rename', 0)).toBe('report (1).pdf')
    expect(collisionCandidateName('Docs', 'directory', winEn, 'copy', 1)).toBe('Docs - Copy (2)')
  })

  it('detects an explicit locale without reflecting arbitrary UI state', () => {
    expect(detectFileNamingConvention('win32', { AGENT_WORK_STUDIO_LOCALE: 'zh-CN' })).toEqual({
      platform: 'windows',
      chinese: true,
    })
    expect(detectFileNamingConvention('linux', { LC_ALL: 'C.UTF-8', AGENT_WORK_STUDIO_LOCALE: 'en_US.UTF-8' })).toEqual({
      platform: 'linux',
      chinese: false,
    })
  })
})

describe('file-tree creation and rename', () => {
  it('creates empty files and folders only inside the target directory', async () => {
    const { project, files } = await fixture()
    const file = await files.createEntry(project, 'new.md', 'file')
    expect(file).toEqual({
      status: 'done',
      path: join(project, 'new.md'),
      kind: 'file',
    })
    expect(await fs.readFile(join(project, 'new.md'), 'utf8')).toBe('')
    const directory = await files.createEntry(project, '新建目录', 'directory')
    expect(directory).toEqual({
      status: 'done',
      path: join(project, '新建目录'),
      kind: 'directory',
    })
    expect((await fs.stat(join(project, '新建目录'))).isDirectory()).toBe(true)
    expect((await fs.readdir(join(project, '新建目录')))).toEqual([])
  })

  it('returns conflicts for existing names and succeeds with a fresh name only when confirmed', async () => {
    const { project, files } = await fixture()
    const conflict = await files.createEntry(project, 'alpha.txt', 'file')
    expect(conflict).toMatchObject({
      status: 'conflict',
      path: join(project, 'alpha.txt'),
      name: 'alpha.txt',
      kind: 'file',
    })
    expect(await fs.readFile(join(project, 'alpha.txt'), 'utf8')).toBe('alpha')
    const resolved = await files.createEntry(project, 'alpha.txt', 'file', true)
    expect(resolved).toMatchObject({ status: 'done', kind: 'file' })
    if (resolved.status === 'done') {
      expect(resolved.path).toBe(join(project, 'alpha copy.txt'))
      expect(await fs.readFile(resolved.path, 'utf8')).toBe('')
    }
    expect(await fs.readFile(join(project, 'alpha.txt'), 'utf8')).toBe('alpha')
  })

  it('rejects blank names, traversal, separators, and invalid kinds', async () => {
    const { project, files } = await fixture()
    for (const invalid of ['', '   ', '.', '..', 'a/b', 'a\\b', 'nul\0byte']) {
      await expect(files.createEntry(project, invalid, 'file')).rejects.toThrow()
      await expect(files.renameEntry(join(project, 'alpha.txt'), invalid)).rejects.toThrow()
    }
    await expect(
      files.createEntry(project, 'x', 'symlink' as unknown as 'file'),
    ).rejects.toThrow('类型无效')
    await expect(files.createEntry(join(project, 'alpha.txt'), 'child', 'file')).rejects.toThrow()
    await expect(files.createEntry(project, 'x'.repeat(256), 'file')).rejects.toThrow('过长')
  })

  it('serializes concurrent creations so only one wins the same name', async () => {
    const { project, files } = await fixture()
    const outcomes = await Promise.all([
      files.createEntry(project, 'race.txt', 'file'),
      files.createEntry(project, 'race.txt', 'file'),
    ])
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['conflict', 'done'])
    expect((await fs.stat(join(project, 'race.txt'))).isFile()).toBe(true)
  })

  it('renames files and folders without touching other entries', async () => {
    const { project, files } = await fixture()
    const renamed = await files.renameEntry(join(project, 'alpha.txt'), 'renamed.md')
    expect(renamed).toEqual({
      status: 'done',
      path: join(project, 'renamed.md'),
      kind: 'file',
      previousPath: join(project, 'alpha.txt'),
    })
    expect(await fs.readFile(join(project, 'renamed.md'), 'utf8')).toBe('alpha')
    await expect(fs.access(join(project, 'alpha.txt'))).rejects.toThrow()

    const movedFolder = await files.renameEntry(join(project, 'folder'), '资料')
    expect(movedFolder).toMatchObject({ status: 'done', kind: 'directory' })
    expect(await fs.readFile(join(project, '资料', 'deep', 'nested.txt'), 'utf8')).toBe('nested')
    await expect(fs.access(join(project, 'folder'))).rejects.toThrow()
  })

  it('allows a case-only rename on a case-insensitive volume', async () => {
    const { project, files } = await fixture()
    const lower = join(project, 'alpha.txt')
    let sameEntry = false
    try {
      const left = await fs.lstat(lower)
      const right = await fs.lstat(join(project, 'ALPHA.TXT'))
      sameEntry = left.dev === right.dev && left.ino === right.ino
    } catch {
      // Case-sensitive filesystem: the differently-cased target simply does not exist.
    }
    const result = await files.renameEntry(lower, 'Alpha.txt')
    expect(result).toMatchObject({
      status: 'done',
      path: join(project, 'Alpha.txt'),
      previousPath: lower,
    })
    if (sameEntry) {
      expect(await fs.readdir(project)).toContain('Alpha.txt')
      expect(await fs.readFile(join(project, 'Alpha.txt'), 'utf8')).toBe('alpha')
    }
  })

  it('treats a hard link with a different name as a real conflict, not a case-only rename', async () => {
    const { project, files } = await fixture()
    const alpha = join(project, 'alpha.txt')
    const hardLink = join(project, 'alpha-link.txt')
    await fs.link(alpha, hardLink)
    const result = await files.renameEntry(alpha, 'alpha-link.txt')
    expect(result).toEqual({
      status: 'conflict',
      path: hardLink,
      name: 'alpha-link.txt',
      kind: 'file',
    })
    expect(await fs.readFile(alpha, 'utf8')).toBe('alpha')
    expect(await fs.readFile(hardLink, 'utf8')).toBe('alpha')
  })

  it('returns a rename conflict first and, after confirmation, keeps both entries with a safe suffix', async () => {
    const { project, files } = await fixture()
    const source = join(project, 'alpha.txt')
    const conflict = await files.renameEntry(source, 'folder')
    expect(conflict).toEqual({
      status: 'conflict',
      path: join(project, 'folder'),
      name: 'folder',
      kind: 'directory',
    })
    expect(await fs.readFile(source, 'utf8')).toBe('alpha')
    expect(await fs.readFile(join(project, 'folder', 'inside.md'), 'utf8')).toBe('# inside\n')

    const resolved = await files.renameEntry(source, 'folder', true)
    expect(resolved).toMatchObject({ status: 'done', kind: 'file', previousPath: source })
    if (resolved.status === 'done') {
      expect(resolved.path).toBe(join(project, 'folder copy'))
      expect(await fs.readFile(resolved.path, 'utf8')).toBe('alpha')
    }
    expect((await fs.stat(join(project, 'folder'))).isDirectory()).toBe(true)
    expect(await fs.readFile(join(project, 'folder', 'inside.md'), 'utf8')).toBe('# inside\n')
    await expect(fs.access(source)).rejects.toThrow()
  })
})

describe('recursive copy and move', () => {
  it('copies a file without changing its source and chooses new names on repeated collision', async () => {
    const { project, files } = await fixture()
    const source = join(project, 'alpha.txt')
    // Pasting the source beside itself is the normal duplicate action: it
    // picks a fresh OS-style name without first asking to replace the original.
    const first = await files.copyEntry(source, project)
    expect(first).toMatchObject({ status: 'done', kind: 'file' })
    if (first.status !== 'done') throw new Error('copy failed')
    expect(first.path).toBe(join(project, 'alpha copy.txt'))
    await fs.writeFile(first.path, 'changed copy', 'utf8')
    expect(await fs.readFile(source, 'utf8')).toBe('alpha')

    const second = await files.copyEntry(source, project, true)
    expect(second).toMatchObject({ status: 'done', path: join(project, 'alpha copy 2.txt') })
    expect(await fs.readFile(source, 'utf8')).toBe('alpha')
  })

  it('copies folders recursively and preserves source contents', async () => {
    const { project, files } = await fixture()
    const result = await files.copyEntry(join(project, 'folder'), join(project, 'empty'))
    expect(result).toEqual({
      status: 'done',
      path: join(project, 'empty', 'folder'),
      kind: 'directory',
    })
    expect(await fs.readFile(join(project, 'empty', 'folder', 'deep', 'nested.txt'), 'utf8')).toBe(
      'nested',
    )
    await fs.writeFile(join(project, 'empty', 'folder', 'inside.md'), 'copy edit', 'utf8')
    expect(await fs.readFile(join(project, 'folder', 'inside.md'), 'utf8')).toBe('# inside\n')
  })

  it('duplicates a folder beside itself but refuses to copy it into itself or a descendant', async () => {
    const { project, files } = await fixture()
    const folder = join(project, 'folder')
    const duplicate = await files.copyEntry(folder, project)
    expect(duplicate).toMatchObject({ status: 'done', kind: 'directory' })
    if (duplicate.status !== 'done') throw new Error('copy failed')
    expect(await fs.readFile(join(duplicate.path, 'inside.md'), 'utf8')).toBe('# inside\n')
    expect(await fs.readFile(join(folder, 'inside.md'), 'utf8')).toBe('# inside\n')
    const before = (await fs.readdir(folder)).sort()
    for (const destination of [folder, join(folder, 'deep')]) {
      await expect(files.copyEntry(folder, destination)).rejects.toThrow(
        '不能把文件夹复制到它自身或它的子目录中',
      )
    }
    expect((await fs.readdir(folder)).sort()).toEqual(before)
  })

  it('preserves symlinks as links when copying a folder instead of following their targets', async () => {
    const { base, project, files } = await fixture()
    const outside = join(base, 'outside-secret.txt')
    await fs.writeFile(outside, 'secret', 'utf8')
    await fs.symlink(outside, join(project, 'folder', 'link.txt'))
    const result = await files.copyEntry(join(project, 'folder'), join(project, 'empty'))
    if (result.status !== 'done') throw new Error('copy failed')
    const link = join(project, 'empty', 'folder', 'link.txt')
    expect((await fs.lstat(link)).isSymbolicLink()).toBe(true)
    expect(await fs.readlink(link)).toBe(outside)
  })

  it('never follows a symlink as the mutation source itself', async () => {
    const { base, project, files } = await fixture({
      trash: async () => {
        throw new Error('symlink must be rejected before trash')
      },
    })
    const outside = join(base, 'outside-target.md')
    await fs.writeFile(outside, 'outside stays', 'utf8')
    const link = join(project, 'link.md')
    await fs.symlink(outside, link)
    const destination = join(project, 'empty')
    for (const attempt of [
      () => files.renameEntry(link, 'renamed-link.md'),
      () => files.copyEntry(link, destination),
      () => files.moveEntry(link, destination),
      () => files.deleteEntry(link),
    ]) {
      await expect(attempt()).rejects.toThrow('符号链接')
    }
    expect((await fs.lstat(link)).isSymbolicLink()).toBe(true)
    expect(await fs.readlink(link)).toBe(outside)
    expect(await fs.readFile(outside, 'utf8')).toBe('outside stays')
    expect(await fs.readdir(destination)).toEqual([])
  })

  it('reports a copy conflict in another directory without overwriting, then generates a unique name only on confirm', async () => {
    const { project, files } = await fixture()
    const source = join(project, 'alpha.txt')
    const target = join(project, 'folder', 'alpha.txt')
    await fs.writeFile(target, 'keep me', 'utf8')
    const conflict = await files.copyEntry(source, join(project, 'folder'))
    expect(conflict).toEqual({
      status: 'conflict',
      path: target,
      name: 'alpha.txt',
      kind: 'file',
    })
    expect(await fs.readFile(target, 'utf8')).toBe('keep me')

    const resolved = await files.copyEntry(source, join(project, 'folder'), true)
    expect(resolved).toMatchObject({
      status: 'done',
      path: join(project, 'folder', 'alpha copy.txt'),
      kind: 'file',
    })
    expect(await fs.readFile(target, 'utf8')).toBe('keep me')
    expect(await fs.readFile(source, 'utf8')).toBe('alpha')
  })

  it('moves files and whole folders to a new parent and treats a same-folder move as a no-op', async () => {
    const { project, files } = await fixture()
    const alpha = join(project, 'alpha.txt')
    const movedFile = await files.moveEntry(alpha, join(project, 'empty'))
    expect(movedFile).toEqual({
      status: 'done',
      path: join(project, 'empty', 'alpha.txt'),
      kind: 'file',
      previousPath: alpha,
    })
    await expect(fs.access(alpha)).rejects.toThrow()
    expect(await fs.readFile(join(project, 'empty', 'alpha.txt'), 'utf8')).toBe('alpha')

    const noop = await files.moveEntry(join(project, 'empty', 'alpha.txt'), join(project, 'empty'))
    expect(noop).toEqual({
      status: 'done',
      path: join(project, 'empty', 'alpha.txt'),
      kind: 'file',
      previousPath: join(project, 'empty', 'alpha.txt'),
    })

    const movedFolder = await files.moveEntry(join(project, 'folder'), join(project, 'empty'))
    expect(movedFolder).toMatchObject({
      status: 'done',
      path: join(project, 'empty', 'folder'),
      kind: 'directory',
    })
    expect(await fs.readFile(join(project, 'empty', 'folder', 'inside.md'), 'utf8')).toBe(
      '# inside\n',
    )
    await expect(fs.access(join(project, 'folder'))).rejects.toThrow()
  })

  it('refuses to move a folder into itself or a descendant', async () => {
    const { project, files } = await fixture()
    for (const destination of [join(project, 'folder'), join(project, 'folder', 'deep')]) {
      await expect(files.moveEntry(join(project, 'folder'), destination)).rejects.toThrow(
        '不能把文件夹移动到它自身或它的子目录中',
      )
    }
    expect(await fs.readFile(join(project, 'folder', 'inside.md'), 'utf8')).toBe('# inside\n')
  })

  it('asks before a move collision, leaves both sides alone on conflict, and keeps both after confirmation', async () => {
    const { project, files } = await fixture()
    const source = join(project, 'alpha.txt')
    const destination = join(project, 'empty')
    await fs.writeFile(join(destination, 'alpha.txt'), 'existing', 'utf8')
    const conflict = await files.moveEntry(source, destination)
    expect(conflict).toMatchObject({ status: 'conflict', name: 'alpha.txt', kind: 'file' })
    expect(await fs.readFile(source, 'utf8')).toBe('alpha')
    expect(await fs.readFile(join(destination, 'alpha.txt'), 'utf8')).toBe('existing')

    const result = await files.moveEntry(source, destination, true)
    expect(result).toMatchObject({
      status: 'done',
      path: join(destination, 'alpha copy.txt'),
      previousPath: source,
    })
    expect(await fs.readFile(join(destination, 'alpha.txt'), 'utf8')).toBe('existing')
    expect(await fs.readFile(join(destination, 'alpha copy.txt'), 'utf8')).toBe('alpha')
    await expect(fs.access(source)).rejects.toThrow()
  })
})

describe('recoverable deletion', () => {
  it('moves files and folders to the native macOS trash without touching other entries', async () => {
    const { home, project, files } = await fixture()
    const alpha = join(project, 'alpha.txt')
    expect(await files.deleteEntry(alpha)).toEqual({
      status: 'done',
      path: alpha,
      kind: 'removed',
    })
    expect(await fs.readFile(join(home, '.Trash', 'alpha.txt'), 'utf8')).toBe('alpha')
    await expect(fs.access(alpha)).rejects.toThrow()

    expect(await files.deleteEntry(join(project, 'folder'))).toMatchObject({
      status: 'done',
      kind: 'removed',
    })
    expect(await fs.readFile(join(home, '.Trash', 'folder', 'inside.md'), 'utf8')).toBe(
      '# inside\n',
    )
    await expect(fs.access(join(project, 'folder'))).rejects.toThrow()
  })

  it('keeps a recoverable unique name when the trash already has that name', async () => {
    const { home, project, files } = await fixture()
    await fs.mkdir(join(home, '.Trash'), { recursive: true })
    await fs.writeFile(join(home, '.Trash', 'alpha.txt'), 'older trash', 'utf8')
    const result = await files.deleteEntry(join(project, 'alpha.txt'))
    expect(result.status).toBe('done')
    expect(await fs.readFile(join(home, '.Trash', 'alpha.txt'), 'utf8')).toBe('older trash')
    expect(await fs.readFile(join(home, '.Trash', 'alpha copy.txt'), 'utf8')).toBe('alpha')
  })

  it('leaves the item untouched and reports the failure when the trash rejects it', async () => {
    const { project, files } = await fixture({
      trash: async () => {
        throw new Error('废纸篓不可用')
      },
    })
    await expect(files.deleteEntry(join(project, 'alpha.txt'))).rejects.toThrow('废纸篓不可用')
    expect(await fs.readFile(join(project, 'alpha.txt'), 'utf8')).toBe('alpha')
  })

  it('never moves the trash directory itself into the trash', async () => {
    const { home, files } = await fixture()
    await expect(files.deleteEntry(join(home, '.Trash'))).rejects.toThrow()
    await expect(files.deleteEntry(home)).rejects.toThrow('废纸篓')
    expect((await fs.stat(home)).isDirectory()).toBe(true)
  })
})

describe('serialized saves and retired paths', () => {
  it('rejects an in-flight save with the old path after a rename and preserves the renamed file', async () => {
    const { project, files } = await fixture()
    const oldPath = join(project, 'alpha.txt')
    const newPath = join(project, 'renamed.txt')
    const rename = files.renameEntry(oldPath, 'renamed.txt')
    // The save was already dispatched by an editor closure holding the old path.
    const staleSave = files.writeFile(oldPath, 'stale content')
    await rename
    await expect(staleSave).rejects.toThrow('原路径已移动或删除')
    await expect(fs.access(oldPath)).rejects.toThrow()
    expect(await fs.readFile(newPath, 'utf8')).toBe('alpha')
    await files.writeFile(newPath, 'fresh content')
    expect(await fs.readFile(newPath, 'utf8')).toBe('fresh content')
  })

  it('blocks a stale save after deletion until a new entry is explicitly created at that path', async () => {
    const { project, files } = await fixture()
    const path = join(project, 'alpha.txt')
    await files.deleteEntry(path)
    await expect(files.writeFile(path, 'resurrected by stale save')).rejects.toThrow('原路径已移动或删除')
    await expect(fs.access(path)).rejects.toThrow()
    await files.createEntry(project, 'alpha.txt', 'file')
    await files.writeFile(path, 'intentional new file')
    expect(await fs.readFile(path, 'utf8')).toBe('intentional new file')
  })
})

describe('Host transport routes for file management', () => {
  it('exposes create, rename, copy, move and delete over namespaced operations', async () => {
    const base = await fs.realpath(await mkdtemp(join(tmpdir(), 'agent-work-studio-file-host-')))
    cleanups.push(base)
    const home = join(base, 'home')
    const project = join(home, 'project')
    await fs.mkdir(project, { recursive: true })
    await fs.writeFile(join(project, 'alpha.txt'), 'alpha', 'utf8')
    const host = new WorkbenchHost({ root: home, home, stateDir: join(base, 'state') })
    try {
      const created = await host.handle('fs/create-entry', {
        parent: project,
        name: 'notes',
        kind: 'directory',
      }) as { status: string; path: string }
      expect(created).toMatchObject({ status: 'done', path: join(project, 'notes') })

      const conflict = await host.handle('fs/rename-entry', {
        path: join(project, 'alpha.txt'),
        name: 'notes',
      }) as { status: string }
      expect(conflict.status).toBe('conflict')
      const renamed = await host.handle('fs/rename-entry', {
        path: join(project, 'alpha.txt'),
        name: 'notes',
        resolveConflict: true,
      }) as { status: string; path: string }
      expect(renamed.status).toBe('done')
      expect(renamed.path).not.toBe(join(project, 'notes'))
      expect((await fs.stat(renamed.path)).isFile()).toBe(true)
      expect((await fs.stat(join(project, 'notes'))).isDirectory()).toBe(true)
      await expect(fs.access(join(project, 'alpha.txt'))).rejects.toThrow()

      const copied = await host.handle('fs/copy-entry', {
        path: renamed.path,
        targetDirectory: join(project, 'notes'),
      }) as { status: string; path: string }
      expect(copied.status).toBe('done')
      expect(copied.path.startsWith(`${join(project, 'notes')}/`)).toBe(true)
      expect(await fs.readFile(copied.path, 'utf8')).toBe('alpha')

      await host.handle('fs/create-entry', {
        parent: project,
        name: 'destination',
        kind: 'directory',
      })
      const moved = await host.handle('fs/move-entry', {
        path: copied.path,
        targetDirectory: join(project, 'destination'),
      }) as { status: string; path: string; previousPath: string }
      expect(moved.status).toBe('done')
      expect(moved.previousPath).toBe(copied.path)
      expect(moved.path).toBe(join(project, 'destination', copied.path.slice(copied.path.lastIndexOf('/') + 1)))
      expect(await fs.readFile(moved.path, 'utf8')).toBe('alpha')
      await expect(fs.access(copied.path)).rejects.toThrow()
      const removed = await host.handle('fs/delete-entry', {
        path: moved.path,
      }) as { status: string; kind: string }
      expect(removed).toMatchObject({ status: 'done', kind: 'removed' })
      await expect(fs.access(moved.path)).rejects.toThrow()
      const trashed = await fs.readdir(join(home, '.Trash'))
      expect(trashed.length).toBeGreaterThan(0)
    } finally {
      host.dispose()
    }
  })
})
