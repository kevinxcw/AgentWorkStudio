import { promises as fs } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { DocumentReadResult, SpreadsheetWorkbook } from '../shared/types.js'
import { readonlyDocumentKindForPath } from '../shared/fileKinds.js'
import type { WorkbenchFiles } from './files.js'
import { OfficeConverter, type OfficeConverterOptions } from './office.js'
import { openWithDefaultApplication, type LaunchProcess } from './openDefault.js'
import { readSpreadsheetPreview } from './spreadsheets.js'

const MAX_DOCUMENT_BYTES = 64 * 1024 * 1024
const MAX_GENERATED_PDF_BYTES = 96 * 1024 * 1024
const MAX_PDF_ASSET_BYTES = 8 * 1024 * 1024
const MAX_CACHED_CONVERSIONS = 4

export interface WorkbenchDocumentsOptions extends OfficeConverterOptions {
  launch?: LaunchProcess
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Read-only document facade. PDF bytes are returned directly; DOCX/PPTX are
 * converted on demand through a local LibreOffice, while XLSX is parsed into
 * plain display strings. No document is added to the editable text buffers.
 */
export class WorkbenchDocuments {
  readonly office: OfficeConverter
  private readonly launch?: LaunchProcess
  private readonly conversionCache = new Map<string, Promise<Buffer>>()

  constructor(
    private readonly files: WorkbenchFiles,
    options: WorkbenchDocumentsOptions = {},
  ) {
    this.office = new OfficeConverter(options)
    this.launch = options.launch
  }

  async read(path: unknown): Promise<DocumentReadResult> {
    const file = await this.files.resolveExistingFile(path)
    const kind = readonlyDocumentKindForPath(file.target)
    if (!kind) throw new Error('这个文件不是支持的 PDF、DOCX、PPTX 或 XLSX 文档。')
    if (file.size > MAX_DOCUMENT_BYTES) {
      throw new Error('文档超过 64 MB，暂不在工作台中预览；可使用“默认应用打开”。')
    }

    if (kind === 'pdf') {
      const data = await fs.readFile(file.target)
      return {
        kind,
        base64: data.toString('base64'),
        mime: 'application/pdf',
        size: file.size,
        mtimeMs: file.mtimeMs,
        converted: false,
      }
    }

    if (kind === 'xlsx') {
      let workbook: SpreadsheetWorkbook
      try {
        workbook = await readSpreadsheetPreview(await fs.readFile(file.target))
      } catch (error) {
        throw new Error(`无法读取这个 XLSX 文件：${messageOf(error)}`)
      }
      return { kind, workbook, size: file.size, mtimeMs: file.mtimeMs }
    }

    const pdf = await this.convertOffice(file.target, file.size, file.mtimeMs)
    return {
      kind,
      base64: pdf.toString('base64'),
      mime: 'application/pdf',
      size: file.size,
      mtimeMs: file.mtimeMs,
      converted: true,
    }
  }

  private convertOffice(target: string, size: number, mtimeMs: number): Promise<Buffer> {
    const key = `${target}\0${size}\0${mtimeMs}`
    const cached = this.conversionCache.get(key)
    if (cached) return cached

    const pending = this.office.convertToPdf(target).then((pdf) => {
      if (pdf.length > MAX_GENERATED_PDF_BYTES) {
        throw new Error('转换后的 PDF 预览超过 96 MB，无法在载荷中显示。')
      }
      return pdf
    })
    this.conversionCache.set(key, pending)
    while (this.conversionCache.size > MAX_CACHED_CONVERSIONS) {
      const oldest = this.conversionCache.keys().next().value as string | undefined
      if (!oldest) break
      this.conversionCache.delete(oldest)
    }
    pending.catch(() => {
      if (this.conversionCache.get(key) === pending) this.conversionCache.delete(key)
    })
    return pending
  }

  async openWithDefault(path: unknown): Promise<void> {
    const file = await this.files.resolveExistingFile(path)
    const launcher = this.launch
      ? (command: string, args: string[]) => this.launch!(command, args, {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        })
      : undefined
    await openWithDefaultApplication(file.target, process.platform, launcher)
  }

  /**
   * Serve only PDF.js's own CMap/font/WASM assets. The caller has already
   * checked the DSH owner session; no user-chosen path is accepted here.
   */
  async readPdfAsset(relative: string): Promise<{ data: Buffer; contentType: string }> {
    const match = /^pdfjs\/(cmaps|standard_fonts|wasm|iccs)\/([A-Za-z0-9_.-]+)$/.exec(relative)
    if (!match) throw new Error('未知的 PDF 资源。')
    const directory = match[1]
    const filename = match[2]
    if (!filename || filename === '.' || filename === '..') throw new Error('无效的 PDF 资源。')
    const require = createRequire(import.meta.url)
    const packageRoot = dirname(require.resolve('pdfjs-dist/package.json'))
    const root = join(packageRoot, directory)
    const target = join(root, filename)
    const info = await fs.stat(target)
    if (!info.isFile()) throw new Error('PDF 资源不是普通文件。')
    if (info.size > MAX_PDF_ASSET_BYTES) throw new Error('PDF 资源过大。')
    const extension = filename.toLowerCase().split('.').pop()
    const contentType = extension === 'wasm'
      ? 'application/wasm'
      : extension === 'js'
        ? 'text/javascript; charset=utf-8'
        : extension === 'ttf'
          ? 'font/ttf'
          : 'application/octet-stream'
    return { data: await fs.readFile(target), contentType }
  }

  /**
   * Serve the locally installed Mermaid browser build. The Client loads this
   * script only after it first encounters a ```mermaid fence, so diagrams
   * never require a CDN or an initial 4 MB download.
   */
  async readMermaidAsset(): Promise<{ data: Buffer; contentType: string }> {
    const require = createRequire(import.meta.url)
    const packageRoot = dirname(require.resolve('mermaid/package.json'))
    const target = join(packageRoot, 'dist', 'mermaid.min.js')
    const info = await fs.stat(target)
    if (!info.isFile()) throw new Error('Mermaid 资源不是普通文件。')
    if (info.size > 16 * 1024 * 1024) throw new Error('Mermaid 资源过大。')
    return {
      data: await fs.readFile(target),
      contentType: 'text/javascript; charset=utf-8',
    }
  }
}
