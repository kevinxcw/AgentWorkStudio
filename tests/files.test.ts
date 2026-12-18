import { afterEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { WorkbenchFiles } from '../src/host/files'

const cleanup: string[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function fixture(): Promise<{ root: string; outside: string; files: WorkbenchFiles }> {
  const base = await mkdtemp(join(tmpdir(), 'agent-work-studio-files-'))
  cleanup.push(base)
  const root = join(base, 'home')
  const outside = join(base, 'outside')
  await fs.mkdir(join(root, 'notes', 'nested'), { recursive: true })
  await fs.mkdir(join(root, '.hidden'), { recursive: true })
  await fs.mkdir(outside, { recursive: true })
  await fs.writeFile(join(root, 'notes', 'draft.md'), '# draft\n', 'utf8')
  await fs.writeFile(join(root, 'z.txt'), 'last', 'utf8')
  await fs.writeFile(join(root, 'a.txt'), 'first', 'utf8')
  await fs.writeFile(join(root, 'data.bin'), Buffer.from([0, 1, 2, 3]))
  await fs.writeFile(join(outside, 'secret.txt'), 'outside', 'utf8')
  await fs.symlink(outside, join(root, 'escape-link'))
  await fs.symlink(join(outside, 'secret.txt'), join(root, 'secret-link.txt'))
  await fs.symlink(join(root, 'does-not-exist'), join(root, 'dangling-link'))
  return { root, outside, files: new WorkbenchFiles(root) }
}

describe('WorkbenchFiles', () => {
  it('lists directories before files with relative slash paths and hidden flags', async () => {
    const { files } = await fixture()
    const entries = await files.listDir('')
    expect(entries.map((entry) => entry.name)).toEqual(['.hidden', 'notes', 'a.txt', 'data.bin', 'z.txt'])
    const drafts = await files.listDir('notes')
    expect(drafts).toEqual([
      { name: 'nested', path: 'notes/nested', kind: 'directory', hidden: false },
      { name: 'draft.md', path: 'notes/draft.md', kind: 'file', hidden: false },
    ])
    expect(drafts[0].path).not.toContain('\\')
  })

  it('reads and writes relative files inside the root', async () => {
    const { root, files } = await fixture()
    const read = await files.readFile('notes/draft.md')
    expect(read.content).toBe('# draft\n')
    expect(read.size).toBe(8)
    expect(read.mtimeMs).toBeGreaterThan(0)
    await files.writeFile('notes/draft.md', '# changed\n')
    expect(await fs.readFile(join(root, 'notes', 'draft.md'), 'utf8')).toBe('# changed\n')
    await files.writeFile('created.txt', 'new file')
    expect(await fs.readFile(join(root, 'created.txt'), 'utf8')).toBe('new file')
  })

  it('rejects absolute paths, parent traversal, and symlink escapes', async () => {
    const { files, outside } = await fixture()
    await expect(files.readFile('../outside/secret.txt')).rejects.toThrow('路径超出')
    await expect(files.readFile('/etc/hosts')).rejects.toThrow('相对')
    await expect(files.listDir('escape-link')).rejects.toThrow('符号链接')
    await expect(files.readFile('secret-link.txt')).rejects.toThrow('符号链接')
    await expect(files.writeFile('secret-link.txt', 'overwrite')).rejects.toThrow('符号链接')
    expect(await fs.readFile(join(outside, 'secret.txt'), 'utf8')).toBe('outside')
    await expect(files.writeFile('escape-link/pwn.txt', 'x')).rejects.toThrow()
    expect(await fs.readdir(outside)).toEqual(['secret.txt'])
    await expect(files.writeFile('', 'x')).rejects.toThrow('路径')
  })

  it('rejects dangling symlinks instead of following them outside the root', async () => {
    const { files, outside } = await fixture()
    await expect(files.writeFile('dangling-link', 'escaped?')).rejects.toThrow('符号链接目标不存在')
    await expect(fs.stat(join(outside, 'does-not-exist'))).rejects.toThrow()
  })

  it('rejects binary files, oversized files, and directories as file reads', async () => {
    const { root, files } = await fixture()
    await expect(files.readFile('data.bin')).rejects.toThrow('二进制')
    await expect(files.readFile('notes')).rejects.toThrow('普通文件')
    await fs.writeFile(join(root, 'large.txt'), 'x'.repeat(5 * 1024 * 1024 + 1), 'utf8')
    await expect(files.readFile('large.txt')).rejects.toThrow('5 MB')
    await expect(files.writeFile('large.txt', 'x'.repeat(5 * 1024 * 1024 + 1))).rejects.toThrow('5 MB')
  })
})
