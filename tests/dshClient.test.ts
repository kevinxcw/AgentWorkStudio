import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DshHostClient } from '../src/main/dshClient'

type Handler = (args: Record<string, unknown>, request: IncomingMessage) => unknown

function render(
  path: string,
  args: Record<string, unknown>,
  plugins: Record<string, Handler>,
) {
  if (path === 'session/list') {
    return {
      items: [
        {
          sessionId: 'session-old',
          updatedAt: 1000,
          running: false,
          blank: false,
          cwd: '/Users/example/project',
          projections: { values: { title: '旧会话', agentPreset: 'standard' } },
        },
        {
          sessionId: 'session-new',
          updatedAt: 3000,
          running: true,
          blank: false,
          projections: { values: { title: '正在工作的会话' } },
        },
        { sessionId: 'session-blank', updatedAt: 2000, running: false, blank: true },
      ],
    }
  }
  if (path === 'skills/list') {
    expect(args.request).toEqual({ sessionId: 'session-new' })
    return {
      skills: [
        { name: 'dsh-doc', description: 'DSH docs', path: '/tmp/SKILL.md', modelInvocable: false, whenToUse: 'when asking DSH' },
        { name: 'plain', description: 'No path', modelInvocable: true },
      ],
    }
  }
  if (path === 'pluginManager/listPlugins') {
    return [
      { entryId: 'row-a', moduleName: 'my-plugin', enabled: true, fiberPhase: 'active', meta: { title: { zh: '插件行 A', en: 'Row A' } } },
      { entryId: 'row-b', moduleName: 'my-plugin/sub', enabled: false, fiberPhase: null, readOnlyReason: 'core' },
    ]
  }
  if (path === 'pluginManager/listBundles') {
    return [
      {
        name: 'my-plugin',
        enabled: true,
        installed: true,
        optional: false,
        official: false,
        availability: 'profile',
        meta: { title: { zh: '我的插件' }, description: { zh: '本地插件说明' } },
        rows: [{ rowId: 'row-a', moduleName: 'my-plugin' }],
      },
    ]
  }
  if (plugins[path]) return plugins[path](args, {} as IncomingMessage)
  throw new Error(`unexpected RPC ${path}`)
}

async function startHost(plugins: Record<string, Handler> = {}) {
  const calls: { path: string; args: Record<string, unknown>; cookie: string | undefined }[] = []
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (request.method === 'GET' && url.pathname === '/') {
      expect(url.searchParams.get('token')).toBe('test-secret')
      response.writeHead(303, { location: '/', 'set-cookie': 'dsh-auth-test=ok; Path=/; HttpOnly; SameSite=Strict' })
      response.end()
      return
    }
    if (request.method === 'POST' && url.pathname.startsWith('/api/')) {
      const chunks: Buffer[] = []
      request.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
      request.on('end', () => {
        const cookie = request.headers.cookie
        if (cookie !== 'dsh-auth-test=ok') {
          response.writeHead(401)
          response.end('unauthorized')
          return
        }
        const method = url.pathname.slice('/api/'.length)
        const envelope = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          type: string
          rpcId: string
          method: string
          payload: { args: Record<string, unknown> }
        }
        calls.push({ path: method, args: envelope.payload.args, cookie })
        try {
          expect(envelope.type).toBe('client-request')
          expect(envelope.method).toBe(method)
          const value = render(method, envelope.payload.args, plugins)
          response.writeHead(200, { 'content-type': 'application/json' })
          response.end(JSON.stringify({ type: 'server-response', rpcId: envelope.rpcId, result: { ok: true, value } }))
        } catch (error) {
          response.writeHead(200, { 'content-type': 'application/json' })
          response.end(JSON.stringify({ type: 'server-response', rpcId: envelope.rpcId, result: { ok: false, error: { code: 'gateway/bad-request', message: String(error) } } }))
        }
      })
      return
    }
    response.writeHead(404)
    response.end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('no test server port')
  return {
    url: `http://127.0.0.1:${address.port}/?token=test-secret`,
    calls,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  }
}

const servers: Awaited<ReturnType<typeof startHost>>[] = []
const tempDirs: string[] = []
afterEach(async () => {
  while (servers.length) await servers.pop()!.close()
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('DshHostClient', () => {
  it('exchanges the launch token and reads one consistent live catalog over authenticated RPC', async () => {
    const host = await startHost()
    servers.push(host)
    const client = new DshHostClient()
    const catalog = await client.catalog(host.url)
    expect(catalog.sessions.map((item) => item.sessionId)).toEqual(['session-new', 'session-blank', 'session-old'])
    expect(catalog.sessions[0]).toMatchObject({ title: '正在工作的会话', running: true, blank: false })
    expect(catalog.sessions[1].title).toBe('新会话')
    expect(catalog.sessions[2]).toMatchObject({ title: '旧会话', cwd: '/Users/example/project', agentPreset: 'standard' })
    expect(catalog.skills).toEqual([
      { name: 'dsh-doc', description: 'DSH docs', path: '/tmp/SKILL.md', whenToUse: 'when asking DSH', modelInvocable: false },
      { name: 'plain', description: 'No path', modelInvocable: true },
    ])
    expect(catalog.bundles).toEqual([
      expect.objectContaining({ name: 'my-plugin', title: '我的插件', description: '本地插件说明', enabled: true, installed: true, pluginIds: ['row-a'] }),
    ])
    expect(catalog.plugins[0]).toMatchObject({ entryId: 'row-a', title: '插件行 A', enabled: true, active: true })
    expect(catalog.plugins[1]).toMatchObject({ entryId: 'row-b', enabled: false, active: false, readOnlyReason: 'core' })
    // /api/skills/list uses the most recent nonblank Session, not the first array row.
    expect(host.calls.find((call) => call.path === 'skills/list')?.args).toEqual({ request: { sessionId: 'session-new' } })
    // The process credential stays in main memory, never in the catalog.
    expect(JSON.stringify(catalog)).not.toContain('test-secret')
  })

  it('passes the generated RPC argument names when changing shared plugin state', async () => {
    const host = await startHost({
      'pluginManager/setPluginEnabled': (args) => ({ application: 'applied', target: args.id, enabled: args.enabled }),
      'pluginManager/setBundleEnabled': (args) => ({ application: 'applied', target: args.name, enabled: args.enabled }),
    })
    servers.push(host)
    const client = new DshHostClient()
    await client.setPluginEnabled(host.url, 'row-a', false)
    await client.setBundleEnabled(host.url, 'my-plugin', true)
    expect(host.calls.find((call) => call.path === 'pluginManager/setPluginEnabled')?.args).toEqual({ id: 'row-a', enabled: false })
    expect(host.calls.find((call) => call.path === 'pluginManager/setBundleEnabled')?.args).toEqual({ name: 'my-plugin', enabled: true })
  })

  it('surfaces DSH management failures rather than pretending local state changed', async () => {
    const host = await startHost({
      'pluginManager/setPluginEnabled': () => ({ application: 'failed', error: { code: 'unknown-plugin', diagnostic: 'not installed' } }),
    })
    servers.push(host)
    const client = new DshHostClient()
    await expect(client.setPluginEnabled(host.url, 'missing', true)).rejects.toThrow(/unknown-plugin|not installed/)
  })

  it('rejects non-loopback URLs before making any request', async () => {
    const client = new DshHostClient()
    await expect(client.catalog('https://example.com/?token=secret')).rejects.toThrow(/回环/)
  })

  it('reads Markdown skill sources only and rejects other files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'workbench-skill-'))
    tempDirs.push(dir)
    const md = join(dir, 'SKILL.md')
    const txt = join(dir, 'secret.txt')
    writeFileSync(md, '# Skill\n\nInstructions.')
    writeFileSync(txt, 'not markdown')
    const client = new DshHostClient()
    await expect(client.readSkill(md)).resolves.toBe('# Skill\n\nInstructions.')
    await expect(client.readSkill(txt)).rejects.toThrow(/Markdown/)
  })
})
