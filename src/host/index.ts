import type { IncomingMessage, ServerResponse } from 'node:http'
import { WorkbenchHost, hostDefaultsFromEnvironment } from './workbenchHost.js'

export const name = 'agent-work-studio'
export const inject = ['webServer']

const API_PREFIX = '/agent-work-studio/api'
const ASSET_PREFIX = '/agent-work-studio/assets'
const MAX_REQUEST_BYTES = 8 * 1024 * 1024
const HEADER = 'x-agent-work-studio'

interface WebRoute {
  kind: 'prefix'
  path: string
  auth: 'required'
  handler: (req: IncomingMessage, res: ServerResponse, peer?: { principal?: { kind?: string } }) => void | Promise<void>
}

interface HostContext {
  webServer: { register(route: WebRoute): () => void }
  effect(callback: () => () => void, label?: string): void
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    req.on('data', (chunk: Buffer) => {
      total += chunk.length
      if (total > MAX_REQUEST_BYTES) {
        reject(new Error('请求体过大。'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (total === 0) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new Error('请求体不是有效的 JSON。'))
      }
    })
    req.on('error', reject)
  })
}

function createRoute(host: WorkbenchHost): WebRoute {
  return {
    kind: 'prefix',
    path: API_PREFIX,
    auth: 'required',
    handler: async (req, res, peer) => {
      if (peer?.principal?.kind !== 'owner') {
        sendJson(res, 403, { ok: false, error: '只有本机所有者可以访问工作台数据。' })
        return
      }
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: '只支持 POST 请求。' })
        return
      }
      if (req.headers[HEADER] !== '1') {
        sendJson(res, 403, { ok: false, error: '缺少工作台请求标记。' })
        return
      }
      const pathname = new URL(req.url ?? '/', 'http://dsh.invalid').pathname
      if (!pathname.startsWith(`${API_PREFIX}/`)) {
        sendJson(res, 404, { ok: false, error: '未知的工作台接口。' })
        return
      }
      const route = pathname.slice(API_PREFIX.length + 1)
      try {
        const body = await readJson(req)
        const value = await host.handle(route, body)
        sendJson(res, 200, { ok: true, value })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        sendJson(res, 400, { ok: false, error: message })
      }
    },
  }
}

function createAssetRoute(host: WorkbenchHost): WebRoute {
  return {
    kind: 'prefix',
    path: ASSET_PREFIX,
    auth: 'required',
    handler: async (req, res, peer) => {
      if (peer?.principal?.kind !== 'owner') {
        sendJson(res, 403, { ok: false, error: '只有本机所有者可以访问工作台资源。' })
        return
      }
      if (req.method !== 'GET') {
        sendJson(res, 405, { ok: false, error: '资源接口只支持 GET 请求。' })
        return
      }
      try {
        const pathname = new URL(req.url ?? '/', 'http://dsh.invalid').pathname
        if (!pathname.startsWith(`${ASSET_PREFIX}/`)) {
          sendJson(res, 404, { ok: false, error: '未知资源。' })
          return
        }
        const relative = decodeURIComponent(pathname.slice(ASSET_PREFIX.length + 1))
        const asset = relative === 'mermaid/mermaid.min.js'
          ? await host.documents.readMermaidAsset()
          : await host.documents.readPdfAsset(relative)
        res.writeHead(200, {
          'content-type': asset.contentType,
          'content-length': asset.data.length,
          'cache-control': 'private, max-age=3600',
          'x-content-type-options': 'nosniff',
        })
        res.end(asset.data)
      } catch {
        sendJson(res, 404, { ok: false, error: 'PDF 资源不存在或不可读。' })
      }
    },
  }
}

/**
 * DSH Host entry: registers one same-origin, authenticated API route and owns
 * the terminal processes until the plugin is unloaded.
 */
export function apply(ctx: HostContext): void {
  const host = new WorkbenchHost(hostDefaultsFromEnvironment())
  ctx.effect(() => {
    const disposeRoute = ctx.webServer.register(createRoute(host))
    const disposeAssetRoute = ctx.webServer.register(createAssetRoute(host))
    return () => {
      disposeAssetRoute()
      disposeRoute()
      host.dispose()
    }
  }, 'agent-work-studio: API route and terminals')
}

export { WorkbenchHost } from './workbenchHost.js'
export { TerminalManager } from './terminals.js'
export { WorkbenchFiles } from './files.js'
export { StateStore } from './stateStore.js'
