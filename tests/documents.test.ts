import { afterEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { EventEmitter } from 'node:events'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, rm, chmod, writeFile } from 'node:fs/promises'
import { WorkbenchFiles } from '../src/host/files'
import { WorkbenchDocuments } from '../src/host/documents'
import { defaultAppCommand, openWithDefaultApplication } from '../src/host/openDefault'
import { OfficeConverter } from '../src/host/office'
import { readSpreadsheetPreview } from '../src/host/spreadsheets'

const fixtures = resolve(process.cwd(), 'tests/fixtures/documents')
const cleanup: string[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function tempDir(): Promise<string> {
  const directory = await fs.realpath(await mkdtemp(join(tmpdir(), 'agent-work-studio-documents-')))
  cleanup.push(directory)
  return directory
}

describe('read-only document reading', () => {
  it('returns validated PDF bytes and parses XLSX cells and sheets without formulas', async () => {
    const files = new WorkbenchFiles(fixtures, fixtures)
    const documents = new WorkbenchDocuments(files)
    const pdfBytes = await fs.readFile(join(fixtures, 'sample.pdf'))
    const pdf = await documents.read('sample.pdf')
    expect(pdf.kind).toBe('pdf')
    if (pdf.kind === 'pdf') {
      expect(pdf.base64).toBe(pdfBytes.toString('base64'))
      expect(pdf.mime).toBe('application/pdf')
      expect(pdf.converted).toBe(false)
    }

    const workbook = await documents.read('sample.xlsx')
    expect(workbook.kind).toBe('xlsx')
    if (workbook.kind === 'xlsx') {
      expect(workbook.workbook.totalSheets).toBe(2)
      expect(workbook.workbook.sheets.map((sheet) => sheet.name)).toEqual(['数据', 'Second'])
      expect(workbook.workbook.sheets[0].rows).toEqual([
        ['名称', '数量', '完成', '日期'],
        ['苹果', '12', 'TRUE', '2026-12-19'],
        ['banana', '3.5', 'FALSE', ''],
        ['含,逗号', '换行\n单元格', '', ''],
      ])
      expect(workbook.workbook.sheets[1].rows).toEqual([['Only second sheet']])
    }
    await expect(documents.read('sample.csv')).rejects.toThrow('不是支持的')
  })

  it('returns rectangular display rows and reports original sheet dimensions', async () => {
    const source = await fs.readFile(join(fixtures, 'sample.xlsx'))
    const workbook = await readSpreadsheetPreview(source)
    const joined = workbook.sheets.flatMap((sheet) => sheet.rows.flat()).join('')
    expect(joined).toContain('苹果')
    expect(workbook.truncated).toBe(false)
    for (const sheet of workbook.sheets) {
      expect(sheet.rows.length).toBeLessThanOrEqual(sheet.rowCount)
      for (const row of sheet.rows) expect(row).toHaveLength(sheet.columnCount)
    }
  })

  it('converts DOCX/PPTX through an injected local executable and removes its temp copy', async () => {
    const directory = await tempDir()
    const script = join(directory, 'fake-soffice.mjs')
    await writeFile(script, [
      '#!/usr/bin/env node',
      "import { copyFileSync } from 'node:fs'",
      'const args = process.argv.slice(2)',
      "const outputIndex = args.indexOf('--outdir')",
      "const outputDirectory = outputIndex >= 0 ? args[outputIndex + 1] : ''",
      'if (!outputDirectory) process.exit(2)',
      `copyFileSync(${JSON.stringify(join(fixtures, 'sample.pdf'))}, outputDirectory + '/source.pdf')`,
    ].join('\n'), 'utf8')
    await chmod(script, 0o755)
    const tempRoot = join(directory, 'office-jobs')
    const files = new WorkbenchFiles(fixtures, fixtures)
    const documents = new WorkbenchDocuments(files, { sofficePath: script, tempRoot })
    for (const source of ['sample.docx', 'sample.pptx']) {
      const result = await documents.read(source)
      expect(result.kind).toBe(source.endsWith('.docx') ? 'docx' : 'pptx')
      if (result.kind === 'docx' || result.kind === 'pptx') {
        expect(result.converted).toBe(true)
        expect(result.mime).toBe('application/pdf')
        expect(result.base64.length).toBeGreaterThan(100)
      }
    }
    expect((await fs.readdir(tempRoot)).filter((name) => name.startsWith('job-'))).toEqual([])
  })

  it('explains the LibreOffice requirement and never treats DOCX as a text file', async () => {
    const files = new WorkbenchFiles(fixtures, fixtures)
    const documents = new WorkbenchDocuments(files, { sofficePath: '/nonexistent/aw-studio-no-soffice' })
    await expect(documents.read('sample.docx')).rejects.toThrow(/LibreOffice/)
    await expect(documents.read('sample.pptx')).rejects.toThrow(/LibreOffice/)
    await expect(new OfficeConverter({ sofficePath: '/nonexistent/soffice' }).isAvailable()).resolves.toBe(false)
  })

  it('serves only allowlisted PDF.js internal assets', async () => {
    const files = new WorkbenchFiles(fixtures, fixtures)
    const documents = new WorkbenchDocuments(files)
    const cmap = await documents.readPdfAsset('pdfjs/cmaps/UniGB-UCS2-H.bcmap')
    expect(cmap.data.length).toBeGreaterThan(100)
    expect(cmap.contentType).toBe('application/octet-stream')
    await expect(documents.readPdfAsset('pdfjs/../package.json')).rejects.toThrow('未知的 PDF 资源')
    await expect(documents.readPdfAsset('pdfjs/cmaps/not-there.bcmap')).rejects.toThrow()
  })

  it('serves the locally installed Mermaid browser bundle for lazy loading', async () => {
    const documents = new WorkbenchDocuments(new WorkbenchFiles(fixtures, fixtures))
    const asset = await documents.readMermaidAsset()
    expect(asset.contentType).toBe('text/javascript; charset=utf-8')
    expect(asset.data.length).toBeGreaterThan(500_000)
    expect(asset.data.toString('utf8')).toContain('mermaid:cdnCopy')
  })

  it('opens a verified file with the platform default application and never a shell', async () => {
    expect(defaultAppCommand('/tmp/a b.pdf', 'darwin')).toEqual({
      command: '/usr/bin/open',
      args: ['/tmp/a b.pdf'],
    })
    expect(defaultAppCommand('C:\\notes\\a.docx', 'win32')).toEqual({
      command: 'explorer.exe',
      args: ['C:\\notes\\a.docx'],
    })
    expect(defaultAppCommand('/tmp/a.xlsx', 'linux')).toEqual({
      command: 'xdg-open',
      args: ['/tmp/a.xlsx'],
    })

    let launched: { command: string; args: string[]; options: unknown } | null = null
    const fakeLaunch = ((command: string, args: string[], options: unknown) => {
      launched = { command, args, options }
      const child = new EventEmitter() as any
      child.unref = () => undefined
      queueMicrotask(() => child.emit('spawn'))
      return child
    }) as any
    await openWithDefaultApplication('/tmp/verified file.docx', 'darwin', fakeLaunch)
    expect(launched).toMatchObject({
      command: '/usr/bin/open',
      args: ['/tmp/verified file.docx'],
      options: { detached: true, stdio: 'ignore' },
    })

    const files = new WorkbenchFiles(fixtures, fixtures)
    const documents = new WorkbenchDocuments(files, { launch: fakeLaunch })
    await expect(documents.openWithDefault('missing.xlsx')).rejects.toThrow()
    await documents.openWithDefault('sample.xlsx')
    expect(launched).toMatchObject({ args: [join(fixtures, 'sample.xlsx')] })
  })
})
