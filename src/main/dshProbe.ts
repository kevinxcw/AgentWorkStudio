import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { DshProbeKind, DshProbeResult } from '../shared/types'
import { redactDshMessage } from './dshManager'

const DEFAULT_PROBE_TIMEOUT_MS = 2_200
const MAX_PROBE_BODY_CHARS = 160 * 1024

/** The documented default of `dsh web`; used only as a discovery guess. */
export const DEFAULT_DSH_WEB_URL = 'http://127.0.0.1:3080/'

function loopbackUrl(raw: string): URL | null {
  try {
    const url = new URL(raw.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    const host = url.hostname.replace(/^\[|\]$/g, '')
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') return null
    return url
  } catch {
    return null
  }
}

function hasReadyPageMarkers(body: string): boolean {
  return (
    /<title>\s*DeepSeek Harness\s*<\/title>/i.test(body) ||
    (body.includes('__DSH_BOOT__') && body.includes('__DSH_BOOT_READY__'))
  )
}

function hasLoginPageMarkers(body: string): boolean {
  return /<title>\s*Connect to this Host\s*<\/title>/i.test(body) && body.includes('dsh-device-pairing')
}

function cookieList(response: IncomingMessage): string[] {
  const value = response.headers['set-cookie']
  if (!value) return []
  return Array.isArray(value) ? value : [value]
}

/**
 * Check one loopback URL without following redirects or changing state.
 *
 * DSH's root is identifiable in three relevant cases:
 * - a valid startup-token URL answers 303 and sets a `dsh-auth-…` cookie;
 * - an authenticated client gets the HTML shell titled "DeepSeek Harness";
 * - an unauthenticated client gets DSH's own 401 "Connect to this Host" page.
 *
 * The last case is reported as `needs-auth`, not as a failed/absent server,
 * so callers do not start a second DSH beside one that is already running.
 */
export function probeDshUrl(raw: string, timeoutMs = DEFAULT_PROBE_TIMEOUT_MS): Promise<DshProbeResult> {
  const url = loopbackUrl(raw)
  if (!url) {
    return Promise.resolve({
      url: raw.trim(),
      kind: 'not-dsh',
      message: '只支持本机回环地址（127.0.0.1、localhost 或 ::1）。',
    })
  }

  return new Promise((resolve) => {
    let settled = false
    let request: ReturnType<typeof httpRequest> | null = null
    const done = (kind: DshProbeKind, message?: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ url: raw.trim(), kind, ...(message ? { message } : {}) })
    }
    const timer = setTimeout(() => {
      request?.destroy(new Error('timeout'))
      done('unavailable', '连接超时。')
    }, timeoutMs)
    timer.unref()

    const options = {
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      headers: {
        Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
        'User-Agent': 'Agent-Work-Studio-DSH-Probe',
      },
      ...(url.protocol === 'https:' ? { rejectUnauthorized: false } : {}),
    }

    try {
      request =
        url.protocol === 'https:'
          ? httpsRequest(options, onResponse)
          : httpRequest(options, onResponse)
    } catch (error) {
      done('unavailable', redactDshMessage((error as Error).message))
      return
    }
    request.on('error', (error: NodeJS.ErrnoException) => {
      if (settled) return
      const detail = error.code === 'ECONNREFUSED' ? '连接被拒绝' : error.message
      done('unavailable', redactDshMessage(`无法连接：${detail}`))
    })
    request.end()

    function onResponse(response: IncomingMessage): void {
      const status = response.statusCode ?? 0

      // A token exchange is a small 303. Classify it before reading the empty body.
      if (
        (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) &&
        cookieList(response).some((cookie) => /^dsh-auth[^=]*=/i.test(cookie))
      ) {
        response.resume()
        done('ready')
        return
      }

      const chunks: string[] = []
      let stored = 0
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => {
        if (stored >= MAX_PROBE_BODY_CHARS) return
        const piece = chunk.slice(0, MAX_PROBE_BODY_CHARS - stored)
        chunks.push(piece)
        stored += piece.length
      })
      response.on('error', (error) => done('unavailable', redactDshMessage(error.message)))
      response.on('end', () => {
        const body = chunks.join('')
        if (status >= 200 && status < 300 && hasReadyPageMarkers(body)) {
          done('ready')
          return
        }
        if (status === 401 && hasLoginPageMarkers(body)) {
          done('needs-auth', 'DSH Web 正在运行，但需要登录链接或已登录的浏览器会话。')
          return
        }
        // Do not chase redirects from arbitrary local services or to the
        // network. Anything without DSH's own markers is simply not ours.
        done(
          'not-dsh',
          redactDshMessage(`该地址有 HTTP 响应（${status}），但不像是可用的 DSH Web。`),
        )
      })
    }
  })
}

function allowedCandidate(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim()
  if (!trimmed) return null
  const url = loopbackUrl(trimmed)
  return url ? trimmed : null
}

/**
 * Discovery is deliberately bounded: the URL already configured for the
 * workbench, DSH's documented default listener, and DSH_WEB_URL supplied by
 * an enclosing Harness session. It never scans arbitrary local ports.
 */
export function detectionCandidates(
  savedUrl?: string | null,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const candidates: string[] = []
  const seen = new Set<string>()
  for (const raw of [savedUrl, DEFAULT_DSH_WEB_URL, env.DSH_WEB_URL]) {
    const candidate = allowedCandidate(raw)
    if (!candidate || seen.has(candidate)) continue
    seen.add(candidate)
    candidates.push(candidate)
  }
  return candidates
}

export async function detectDsh(
  savedUrl?: string | null,
  env: NodeJS.ProcessEnv = process.env,
): Promise<DshProbeResult[]> {
  const candidates = detectionCandidates(savedUrl, env)
  return Promise.all(candidates.map((candidate) => probeDshUrl(candidate)))
}
