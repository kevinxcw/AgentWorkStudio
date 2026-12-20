import { createReadStream } from 'node:fs'
import { promises as fs } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes } from 'node:crypto'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileExtension, isHtmlPath } from '../shared/fileKinds.js'

const PREVIEW_BASE = '/html-preview'
const MAX_PREVIEW_FILE_BYTES = 64 * 1024 * 1024

const CONTENT_TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  cjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  map: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  apng: 'image/apng',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  eot: 'application/vnd.ms-fontobject',
  wasm: 'application/wasm',
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  aac: 'audio/aac',
  pdf: 'application/pdf',
}

interface PreviewRoot {
  id: string
  path: string
}

interface DecodedPreviewPath {
  root: PreviewRoot
  segments: string[]
  trailingSlash: boolean
}

type PreviewTarget =
  | { kind: 'file'; filePath: string; size: number }
  | { kind: 'redirect'; location: string }
  | { kind: 'too-large' }

function contentTypeFor(filePath: string): string {
  return CONTENT_TYPES[fileExtension(filePath)] ?? 'application/octet-stream'
}

function isHiddenRelativePath(relativePath: string): boolean {
  return relativePath.split(/[\\/]/).some((part) => part.startsWith('.'))
}

function sendText(
  res: ServerResponse,
  status: number,
  body: string,
  extraHeaders: Record<string, string> = {},
): void {
  const data = Buffer.from(body, 'utf8')
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': data.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    ...extraHeaders,
  })
  res.end(data)
}

/**
 * Minimal loopback static server for local HTML previews.
 *
 * A preview is scoped to the directory containing the HTML file (the file's
 * real parent). Requests carry both a per-Host random capability token and an
 * opaque root id. Dot-segments, hidden entries, symlink escapes, writes and
 * directory listings are rejected. Every response is uncached and has no
 * referrer, so the token in the URL is not sent to external links.
 *
 * Scripts in the page still run with the ordinary network/DOM behavior of a
 * browser page, and can read non-hidden files under that one directory. Only
 * open HTML that the user is willing to run in a browser.
 */
export class HtmlPreviewServer {
  private server: Server | null = null
  private starting: Promise<void> | null = null
  private port = 0
  private readonly token = randomBytes(24).toString('base64url')
  private readonly rootsById = new Map<string, PreviewRoot>()
  private readonly rootsByPath = new Map<string, PreviewRoot>()
  private readonly maxFileBytes: number

  constructor(options: { maxFileBytes?: number } = {}) {
    this.maxFileBytes = options.maxFileBytes ?? MAX_PREVIEW_FILE_BYTES
  }

  private get origin(): string {
    return `http://127.0.0.1:${this.port}`
  }

  /** Register one HTML file and return an unguessable loopback URL for it. */
  async register(filePath: string): Promise<string> {
    const realFile = await fs.realpath(filePath)
    const info = await fs.stat(realFile)
    if (!info.isFile()) throw new Error('HTML 预览只接受普通文件。')
    if (!isHtmlPath(realFile)) throw new Error('只能预览 .html 或 .htm 文件。')
    if (info.size > this.maxFileBytes) throw new Error('HTML 文件超过 64 MB，暂不预览。')
    await this.ensureStarted()
    const rootPath = await fs.realpath(dirname(realFile))
    let root = this.rootsByPath.get(rootPath)
    if (!root) {
      root = { id: randomBytes(12).toString('hex'), path: rootPath }
      this.rootsByPath.set(rootPath, root)
      this.rootsById.set(root.id, root)
    }
    const relativeFile = relative(root.path, realFile).split(sep).join('/')
    if (
      !relativeFile
      || relativeFile === '..'
      || relativeFile.startsWith('../')
      || isAbsolute(relativeFile)
      || isHiddenRelativePath(relativeFile)
    ) {
      throw new Error('无法为这个 HTML 文件建立预览范围。')
    }
    const encoded = relativeFile.split('/').map(encodeURIComponent).join('/')
    return `${this.origin}${PREVIEW_BASE}/${this.token}/${root.id}/${encoded}`
  }

  /** Whether this running preview server issued the URL. */
  ownsUrl(urlValue: string): boolean {
    if (!this.server || !this.port) return false
    try {
      const url = new URL(urlValue)
      return url.origin === this.origin
        && url.pathname.startsWith(`${PREVIEW_BASE}/${this.token}/`)
    } catch {
      return false
    }
  }

  /** Map a URL previously issued by this instance back to its local file. */
  async resolveFileUrl(urlValue: string): Promise<string | null> {
    if (!this.server || !this.port) return null
    let url: URL
    try {
      url = new URL(urlValue)
    } catch {
      return null
    }
    if (url.origin !== this.origin) return null
    const target = await this.resolveTarget(url.pathname)
    return target?.kind === 'file' ? target.filePath : null
  }

  dispose(): void {
    const server = this.server
    this.server = null
    this.starting = null
    this.port = 0
    this.rootsById.clear()
    this.rootsByPath.clear()
    if (server) {
      server.closeAllConnections?.()
      server.close()
    }
  }

  private ensureStarted(): Promise<void> {
    if (this.server && this.port) return Promise.resolve()
    if (this.starting) return this.starting
    const server = createServer((request, response) => {
      void this.handleRequest(request, response).catch(() => {
        if (!response.headersSent) sendText(response, 500, '预览服务内部错误。')
        else response.destroy()
      })
    })
    server.on('clientError', (_error, socket) => {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n')
    })
    this.server = server
    this.starting = new Promise<void>((resolveStart, rejectStart) => {
      const onError = (error: Error) => {
        if (this.server === server) {
          this.server = null
          this.starting = null
        }
        server.close()
        rejectStart(new Error(`无法启动本机 HTML 预览服务：${error.message}`))
      }
      server.once('error', onError)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', onError)
        const address = server.address()
        if (!address || typeof address === 'string') {
          if (this.server === server) {
            this.server = null
            this.starting = null
          }
          server.close()
          rejectStart(new Error('无法确定本机 HTML 预览服务端口。'))
          return
        }
        this.port = address.port
        server.unref()
        resolveStart()
      })
    })
    return this.starting
  }

  private decodePath(pathname: string): DecodedPreviewPath | null {
    const prefix = `${PREVIEW_BASE}/${this.token}/`
    if (!pathname.startsWith(prefix)) return null
    const rest = pathname.slice(prefix.length)
    if (!rest) return null
    const trailingSlash = rest.endsWith('/')
    const rawParts = rest.split('/')
    if (trailingSlash) rawParts.pop()
    const rootId = rawParts.shift()
    if (!rootId || !/^[a-f0-9]+$/u.test(rootId)) return null
    const root = this.rootsById.get(rootId)
    if (!root) return null
    const segments: string[] = []
    for (const rawPart of rawParts) {
      if (!rawPart) return null
      let part: string
      try {
        part = decodeURIComponent(rawPart)
      } catch {
        return null
      }
      if (
        !part
        || part === '.'
        || part === '..'
        || part.startsWith('.')
        || part.includes('/')
        || part.includes('\\')
        || part.includes('\0')
      ) {
        return null
      }
      segments.push(part)
    }
    return { root, segments, trailingSlash }
  }

  private async resolveTarget(pathname: string): Promise<PreviewTarget | null> {
    const decoded = this.decodePath(pathname)
    if (!decoded) return null
    const candidate = resolve(decoded.root.path, ...decoded.segments)
    let realPath: string
    try {
      realPath = await fs.realpath(candidate)
    } catch {
      return null
    }
    const relativeTarget = relative(decoded.root.path, realPath)
    if (
      relativeTarget === '..'
      || relativeTarget.startsWith(`..${sep}`)
      || isAbsolute(relativeTarget)
      || (relativeTarget && isHiddenRelativePath(relativeTarget))
    ) {
      return null
    }
    let info
    try {
      info = await fs.stat(realPath)
    } catch {
      return null
    }
    if (info.isDirectory()) {
      if (!decoded.trailingSlash) return { kind: 'redirect', location: `${pathname}/` }
      for (const indexName of ['index.html', 'index.htm']) {
        const indexPath = join(realPath, indexName)
        let realIndex: string
        try {
          realIndex = await fs.realpath(indexPath)
        } catch {
          continue
        }
        const indexRelative = relative(decoded.root.path, realIndex)
        if (
          !indexRelative
          || indexRelative === '..'
          || indexRelative.startsWith(`..${sep}`)
          || isAbsolute(indexRelative)
          || isHiddenRelativePath(indexRelative)
        ) {
          continue
        }
        const indexInfo = await fs.stat(realIndex).catch(() => null)
        if (!indexInfo?.isFile()) continue
        if (indexInfo.size > this.maxFileBytes) return { kind: 'too-large' }
        return { kind: 'file', filePath: realIndex, size: indexInfo.size }
      }
      return null
    }
    if (!info.isFile()) return null
    if (info.size > this.maxFileBytes) return { kind: 'too-large' }
    return { kind: 'file', filePath: realPath, size: info.size }
  }

  private async handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      sendText(response, 405, 'HTML 预览只支持只读请求。', { allow: 'GET, HEAD' })
      return
    }
    let url: URL
    try {
      url = new URL(request.url ?? '/', this.origin)
    } catch {
      sendText(response, 400, '无效的预览请求。')
      return
    }
    const target = await this.resolveTarget(url.pathname)
    if (!target) {
      sendText(response, 404, '这个预览文件不存在，或不在 HTML 文件所在的目录范围内。')
      return
    }
    if (target.kind === 'too-large') {
      sendText(response, 413, '预览文件超过 64 MB。')
      return
    }
    if (target.kind === 'redirect') {
      response.writeHead(308, {
        location: `${target.location}${url.search}`,
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      })
      response.end()
      return
    }
    const headers: Record<string, string | number> = {
      'content-type': contentTypeFor(target.filePath),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'accept-ranges': 'bytes',
    }
    let status = 200
    let start = 0
    let end = target.size - 1
    const rangeHeader = request.headers.range
    if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
      const parsedRange = this.parseRange(rangeHeader, target.size)
      if (!parsedRange) {
        response.writeHead(416, {
          ...headers,
          'content-range': `bytes */${target.size}`,
          'content-length': 0,
        })
        response.end()
        return
      }
      status = 206
      start = parsedRange.start
      end = parsedRange.end
      headers['content-range'] = `bytes ${start}-${end}/${target.size}`
    }
    headers['content-length'] = target.size === 0 ? 0 : end - start + 1
    response.writeHead(status, headers)
    if (request.method === 'HEAD' || target.size === 0) {
      response.end()
      return
    }
    const stream = createReadStream(target.filePath, { start, end })
    stream.on('error', () => response.destroy())
    stream.pipe(response)
  }

  private parseRange(header: string, size: number): { start: number; end: number } | null {
    if (size <= 0) return null
    const match = /^bytes=(\d*)-(\d*)$/u.exec(header.trim())
    if (!match) return null
    const [, rawStart, rawEnd] = match
    if (!rawStart && !rawEnd) return null
    if (!rawStart) {
      const suffix = Number(rawEnd)
      if (!Number.isSafeInteger(suffix) || suffix <= 0) return null
      return { start: Math.max(0, size - suffix), end: size - 1 }
    }
    const start = Number(rawStart)
    const requestedEnd = rawEnd ? Number(rawEnd) : size - 1
    if (
      !Number.isSafeInteger(start)
      || !Number.isSafeInteger(requestedEnd)
      || start < 0
      || start >= size
      || requestedEnd < start
    ) {
      return null
    }
    return { start, end: Math.min(requestedEnd, size - 1) }
  }
}

export { MAX_PREVIEW_FILE_BYTES }
