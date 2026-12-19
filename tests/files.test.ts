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

async function fixture(): Promise<{ home: string; outside: string; files: WorkbenchFiles }> {
  const base = await fs.realpath(await mkdtemp(join(tmpdir(), 'agent-work-studio-files-')))
  cleanup.push(base)
  const home = join(base, 'home')
  const outside = join(base, 'data')
  await fs.mkdir(join(home, 'notes', 'nested'), { recursive: true })
  await fs.mkdir(join(home, '.hidden'), { recursive: true })
  await fs.mkdir(outside, { recursive: true })
  await fs.writeFile(join(home, 'notes', 'draft.md'), '# draft\n', 'utf8')
  await fs.writeFile(join(home, 'z.txt'), 'last', 'utf8')
  await fs.writeFile(join(home, 'a.txt'), 'first', 'utf8')
  await fs.writeFile(join(home, 'data.bin'), Buffer.from([0, 1, 2, 3]))
  await fs.writeFile(join(outside, 'secret.txt'), 'outside', 'utf8')
  return { home, outside, files: new WorkbenchFiles(home, home) }
}

describe('WorkbenchFiles', () => {
  it('lists directories before files with absolute paths and hidden flags', async () => {
    const { home, files } = await fixture()
    const entries = await files.listDir(home)
    expect(entries.map((entry) => entry.name)).toEqual(['.hidden', 'notes', 'a.txt', 'data.bin', 'z.txt'])
    expect(entries.every((entry) => entry.path.startsWith('/'))).toBe(true)
    const drafts = await files.listDir(join(home, 'notes'))
    expect(drafts).toEqual([
      { name: 'nested', path: join(home, 'notes', 'nested'), kind: 'directory', hidden: false },
      { name: 'draft.md', path: join(home, 'notes', 'draft.md'), kind: 'file', hidden: false },
    ])
    expect(drafts[0].path).not.toContain('\\')
  })

  it('expands ~, lists a different absolute root, and exposes fs/stat information', async () => {
    const { outside, files } = await fixture()
    expect((await files.listDir('~')).map((entry) => entry.name)).toContain('a.txt')
    const listed = await files.listDir(outside)
    expect(listed).toEqual([
      { name: 'secret.txt', path: join(outside, 'secret.txt'), kind: 'file', hidden: false },
    ])
    await expect(files.statPath(outside)).resolves.toMatchObject({
      path: outside,
      kind: 'directory',
    })
    await expect(files.statPath(join(outside, 'secret.txt'))).resolves.toMatchObject({
      path: join(outside, 'secret.txt'),
      kind: 'file',
    })
    expect((await files.readFile('~/notes/draft.md')).content).toBe('# draft\n')
  })

  it('reads and writes arbitrary accessible absolute files, including outside the old root', async () => {
    const { home, outside, files } = await fixture()
    const read = await files.readFile(join(home, 'notes', 'draft.md'))
    expect(read.content).toBe('# draft\n')
    expect(read.size).toBe(8)
    expect(read.mtimeMs).toBeGreaterThan(0)
    await files.writeFile(join(home, 'notes', 'draft.md'), '# changed\n')
    expect(await fs.readFile(join(home, 'notes', 'draft.md'), 'utf8')).toBe('# changed\n')
    expect((await files.readFile(join(outside, 'secret.txt'))).content).toBe('outside')
    await files.writeFile(join(outside, 'secret.txt'), 'changed outside')
    await files.writeFile(join(outside, 'created.txt'), 'new file')
    expect(await fs.readFile(join(outside, 'created.txt'), 'utf8')).toBe('new file')
  })

  it('rejects invalid paths, directories as files, binaries, and oversized text', async () => {
    const { home, outside, files } = await fixture()
    await expect(files.readFile('')).rejects.toThrow('路径')
    await expect(files.statPath(`${outside}/missing`)).rejects.toThrow()
    await expect(files.readFile(join(home, 'data.bin'))).rejects.toThrow('二进制')
    await expect(files.readFile(join(home, 'notes'))).rejects.toThrow('普通文件')
    await expect(files.writeFile(join(home, 'notes'), 'x')).rejects.toThrow('目录')
    await fs.writeFile(join(home, 'large.txt'), 'x'.repeat(5 * 1024 * 1024 + 1), 'utf8')
    await expect(files.readFile(join(home, 'large.txt'))).rejects.toThrow('5 MB')
    await expect(
      files.writeFile(join(home, 'large.txt'), 'x'.repeat(5 * 1024 * 1024 + 1)),
    ).rejects.toThrow('5 MB')
  })

  it('reads whitelisted images as base64 with a derived MIME type and size limit', async () => {
    const { home, files } = await fixture()
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
    await fs.mkdir(join(home, 'pics'), { recursive: true })
    await fs.writeFile(join(home, 'pics', 'photo.PNG'), png)
    await fs.writeFile(join(home, 'pics', 'vector.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>', 'utf8')
    const image = await files.readImage('~/pics/photo.PNG')
    expect(image).toMatchObject({ mime: 'image/png', size: png.length })
    expect(Buffer.from(image.base64, 'base64')).toEqual(png)
    expect((await files.readImage(join(home, 'pics', 'vector.svg'))).mime).toBe('image/svg+xml')

    await expect(files.readImage(join(home, 'notes', 'draft.md'))).rejects.toThrow('不支持的图片格式')
    await expect(files.readImage(join(home, 'notes'))).rejects.toThrow('普通文件')
    await fs.writeFile(join(home, 'pics', 'huge.png'), Buffer.alloc(1))
    await fs.truncate(join(home, 'pics', 'huge.png'), 32 * 1024 * 1024 + 1)
    await expect(files.readImage(join(home, 'pics', 'huge.png'))).rejects.toThrow('32 MB')
  })
})
