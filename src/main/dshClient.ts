import { promises as fs } from 'node:fs'
import { redactDshMessage } from './dshManager'
import type {
  DshBundleInfo,
  DshCatalog,
  DshPluginInfo,
  DshSessionInfo,
  DshSkillInfo,
} from '../shared/types'

type JsonRecord = Record<string, unknown>

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {}
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** DSH metadata is localized; the workbench UI is Chinese with English fallback. */
function localized(value: unknown, fallback = ''): string {
  if (typeof value === 'string' && value.trim()) return value.trim()
  const map = record(value)
  return text(map.zh).trim() || text(map.en).trim() || fallback
}

function finiteTime(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

function isLoopback(url: URL): boolean {
  const host = url.hostname.replace(/^\[|\]$/g, '')
  return host === '127.0.0.1' || host === 'localhost' || host === '::1'
}

function requireLoopbackHttpUrl(url: string): URL {
  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    throw new Error('DSH 地址无效。')
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !isLoopback(parsed)) {
    throw new Error('工作台只连接本机回环 DSH 地址。')
  }
  return parsed
}

function safeError(error: unknown): string {
  return redactDshMessage(error instanceof Error ? error.message : String(error))
}

function rpcErrorText(error: unknown): string {
  const item = record(error)
  const code = text(item.code)
  const message = text(item.message) || text(item.diagnostic)
  return [code, message].filter(Boolean).join(': ') || 'DSH Host 拒绝了请求。'
}

/**
 * A small read-mostly DSH client for the Workbench shell. It uses the same
 * browser launch-token exchange and authenticated JSON RPC endpoint as a DSH
 * Web client. Credentials remain in main-process memory and are never sent to
 * the workbench renderer, logs, or test fixtures.
 */
export class DshHostClient {
  private readonly cookies = new Map<string, string>()
  private rpcCounter = 0

  private async authenticate(base: URL): Promise<string> {
    const key = base.origin
    const cached = this.cookies.get(key)
    if (cached) return cached
    let response: Response
    try {
      response = await fetch(base, {
        method: 'GET',
        redirect: 'manual',
        headers: { accept: 'text/html', 'cache-control': 'no-store' },
        signal: AbortSignal.timeout(8_000),
      })
    } catch (error) {
      throw new Error(`无法连接 DSH Host：${safeError(error)}`)
    }
    const setCookies = response.headers.getSetCookie?.() ?? []
    let cookie = ''
    for (const raw of setCookies) {
      const pair = raw.split(';', 1)[0]?.trim() ?? ''
      if (!pair || !pair.includes('=')) continue
      if (/expires=Thu, 01 Jan 1970/i.test(raw) || /max-age=0\b/i.test(raw)) continue
      cookie = cookie ? `${cookie}; ${pair}` : pair
    }
    if (!cookie || (response.status !== 303 && response.status !== 200 && response.status !== 204 && response.status !== 302)) {
      if (response.status === 401) throw new Error('DSH Host 需要登录；请连接带有效登录链接的 Host 或重新启动受管 DSH。')
      throw new Error(`DSH Host 没有接受当前连接（HTTP ${response.status}）。`)
    }
    this.cookies.set(key, cookie)
    return cookie
  }

  private async call(url: string, method: string, args: JsonRecord): Promise<unknown> {
    const base = requireLoopbackHttpUrl(url)
    const endpoint = new URL(`api/${method}`, base.origin + base.pathname)
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let cookie: string
      try {
        cookie = await this.authenticate(base)
      } catch (error) {
        throw new Error(safeError(error))
      }
      let response: Response
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            type: 'client-request',
            rpcId: `workbench-${++this.rpcCounter}`,
            method,
            payload: { args },
          }),
          signal: AbortSignal.timeout(10_000),
        })
      } catch (error) {
        throw new Error(`调用 DSH ${method} 失败：${safeError(error)}`)
      }
      if (response.status === 401 && attempt === 0) {
        this.cookies.delete(base.origin)
        continue
      }
      if (!response.ok) throw new Error(`DSH ${method} 返回 HTTP ${response.status}。`)
      let envelope: JsonRecord
      try {
        envelope = record(await response.json())
      } catch {
        throw new Error(`DSH ${method} 返回了无法识别的响应。`)
      }
      const result = record(envelope.result)
      if (result.ok !== true) throw new Error(rpcErrorText(result.error))
      return result.value
    }
    throw new Error('DSH Host 认证已失效。')
  }

  private async sessions(base: string): Promise<DshSessionInfo[]> {
    const value = await this.call(base, 'session/list', { _request: {} })
    return array(record(value).items)
      .map((raw): DshSessionInfo => {
        const item = record(raw)
        const projections = record(item.projections)
        const values = record(projections.values)
        const sessionId = text(item.sessionId)
        return {
          sessionId,
          title: text(values.title).trim() || (item.blank === true ? '新会话' : `会话 ${sessionId.replace(/^session-/, '').slice(0, 8)}`),
          updatedAt: finiteTime(item.updatedAt),
          running: item.running === true,
          blank: item.blank === true,
          ...(text(item.cwd) ? { cwd: text(item.cwd) } : {}),
          ...(text(values.agentPreset) ? { agentPreset: text(values.agentPreset) } : {}),
        }
      })
      .filter((item) => item.sessionId)
  }

  private async skills(base: string, sessionId: string | undefined): Promise<DshSkillInfo[]> {
    if (!sessionId) return []
    try {
      const value = await this.call(base, 'skills/list', { request: { sessionId } })
      return array(record(value).skills)
        .map((raw): DshSkillInfo => {
          const item = record(raw)
          return {
            name: text(item.name),
            description: text(item.description),
            ...(text(item.path) ? { path: text(item.path) } : {}),
            ...(text(item.whenToUse) ? { whenToUse: text(item.whenToUse) } : {}),
            modelInvocable: item.modelInvocable === true,
          }
        })
        .filter((item) => item.name)
    } catch {
      // Skills depend on a mounted Session composition. A Host with no usable
      // Session can still expose sessions and plugins.
      return []
    }
  }

  private async plugins(base: string): Promise<{ bundles: DshBundleInfo[]; plugins: DshPluginInfo[] }> {
    const [pluginValue, bundleValue] = await Promise.all([
      this.call(base, 'pluginManager/listPlugins', {}),
      this.call(base, 'pluginManager/listBundles', {}),
    ])
    const plugins: DshPluginInfo[] = array(pluginValue)
      .map((raw): DshPluginInfo => {
        const item = record(raw)
        const meta = record(item.meta)
        return {
          entryId: text(item.entryId),
          moduleName: text(item.moduleName),
          title: localized(meta.title, text(item.entryId)),
          description: localized(meta.description),
          enabled: item.enabled === true,
          active: item.fiberPhase === 'active',
          ...(text(item.readOnlyReason) ? { readOnlyReason: text(item.readOnlyReason) } : {}),
        }
      })
      .filter((item) => item.entryId)
    const bundles: DshBundleInfo[] = array(bundleValue)
      .map((raw): DshBundleInfo => {
        const item = record(raw)
        const meta = record(item.meta)
        const rows = array(item.rows)
        const pluginIds = rows
          .map((row) => {
            const r = record(row)
            const entryId = text(r.entryId)
            if (entryId) return entryId
            const moduleName = text(r.moduleName)
            return plugins.find(
              (plugin) => plugin.entryId === text(r.rowId) || (moduleName && plugin.moduleName === moduleName),
            )?.entryId ?? ''
          })
          .filter(Boolean)
        return {
          name: text(item.name),
          title: localized(meta.title, text(item.name)),
          description: localized(meta.description).slice(0, 8_000),
          enabled: item.enabled === true,
          installed: item.installed === true,
          official: item.official === true,
          optional: item.optional === true,
          availability: text(item.availability) || 'unknown',
          ...(text(item.readOnlyReason) ? { readOnlyReason: text(item.readOnlyReason) } : {}),
          pluginIds,
        }
      })
      .filter((item) => item.name)
    return { bundles, plugins }
  }

  async catalog(url: string): Promise<DshCatalog> {
    const base = requireLoopbackHttpUrl(url)
    const [sessions, pluginState] = await Promise.all([this.sessions(base.toString()), this.plugins(base.toString())])
    sessions.sort((a, b) => b.updatedAt - a.updatedAt)
    // DSH skill catalogs are addressed by Session (its cwd and preset decide
    // the visible user-invocable skills). Use the most recent retained Session.
    const presetSession = sessions.find((session) => !session.blank) ?? sessions[0]
    const skills = await this.skills(base.toString(), presetSession?.sessionId)
    return {
      sessions,
      skills,
      bundles: pluginState.bundles,
      plugins: pluginState.plugins,
      fetchedAt: Date.now(),
    }
  }

  async setPluginEnabled(url: string, id: string, enabled: boolean): Promise<void> {
    const value = record(await this.call(url, 'pluginManager/setPluginEnabled', { id, enabled }))
    const failure = record(value.error)
    if (value.application === 'failed' || Object.keys(failure).length > 0) {
      throw new Error(rpcErrorText(failure))
    }
  }

  async setBundleEnabled(url: string, name: string, enabled: boolean): Promise<void> {
    const value = record(await this.call(url, 'pluginManager/setBundleEnabled', { name, enabled }))
    const failure = record(value.error)
    if (value.application === 'failed' || Object.keys(failure).length > 0) {
      throw new Error(rpcErrorText(failure))
    }
  }

  async readSkill(path: string): Promise<string> {
    const normalized = path.trim()
    if (!normalized || normalized.includes('\0') || !/\.md$/i.test(normalized)) {
      throw new Error('这个技能没有可读取的 Markdown 来源文件。')
    }
    const info = await fs.stat(normalized)
    if (!info.isFile()) throw new Error('技能来源不是文件。')
    if (info.size > 512 * 1024) throw new Error('技能文档超过 512 KB，工作台暂不预览。')
    return await fs.readFile(normalized, 'utf8')
  }
}
