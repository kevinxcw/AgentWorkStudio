import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DshManager, extractDshReadyUrl, redactDshMessage, resolveDshLaunch } from '../src/main/dshManager'
import { DEFAULT_DSH_WEB_URL, detectionCandidates, probeDshUrl } from '../src/main/dshProbe'
import { createInitialState, fromPersistedState, isValidPersistedState, toPersistedState, workbenchReducer } from '../src/renderer/src/state/workbench'

describe('DSH process helpers', () => {
  it('recognizes only loopback ready URLs printed by dsh web', () => {
    const secretUrl = 'http://127.0.0.1:50706/?token=secret-value'
    expect(extractDshReadyUrl(`dsh web: ${secretUrl}\r`)).toBe(`${secretUrl}`)
    expect(extractDshReadyUrl('dsh web: http://localhost:3080/')).toBe('http://localhost:3080/')
    expect(extractDshReadyUrl('dsh web: http://[::1]:3080/?token=abc')).toBe('http://[::1]:3080/?token=abc')
    expect(extractDshReadyUrl('dsh web: http://192.168.1.4:3080/')).toBeNull()
    expect(extractDshReadyUrl('opening http://127.0.0.1:3080/')).toBeNull()
    expect(extractDshReadyUrl('dsh web: file:///tmp/x')).toBeNull()
  })

  it('redacts credentials and terminal escapes from diagnostic text', () => {
    const text = '\u001b[31mFailed http://127.0.0.1:3080/?token=abc123&x=1\u001b[0m'
    const cleaned = redactDshMessage(text)
    expect(cleaned).toBe('Failed http://127.0.0.1:3080/?token=<redacted>&x=1')
    expect(cleaned).not.toContain('abc123')
  })

  it('resolves an explicit dsh binary and strips inherited Harness session variables', () => {
    const resolution = resolveDshLaunch({
      WORKBENCH_DSH_BIN: process.execPath,
      DSH_WEB_URL: 'http://127.0.0.1:55880',
      DSH_PROFILE: 'desktop',
      DSH_PROFILE_DIR: '/tmp/desktop-profile',
      ELECTRON_RUN_AS_NODE: '1',
      DSH_HOME: '/tmp/isolated-dsh-home',
    })
    expect(resolution.ok).toBe(true)
    if (!resolution.ok) return
    expect(resolution.launch.command).toBe(process.execPath)
    expect(resolution.launch.args).toEqual(['web', '--no-open', '--port', '0'])
    expect(resolution.launch.env.DSH_HOME).toBe('/tmp/isolated-dsh-home')
    expect(resolution.launch.env.DSH_WEB_URL).toBeUndefined()
    expect(resolution.launch.env.DSH_PROFILE).toBeUndefined()
    expect(resolution.launch.env.DSH_PROFILE_DIR).toBeUndefined()
    expect(resolution.launch.env.ELECTRON_RUN_AS_NODE).toBeUndefined()
  })

  it('reports a missing explicit binary without falling back to an installed one', () => {
    const resolution = resolveDshLaunch({ WORKBENCH_DSH_BIN: '/definitely/not/a/real/dsh' })
    expect(resolution.ok).toBe(false)
    if (!resolution.ok) expect(resolution.message).toContain('WORKBENCH_DSH_BIN')
  })
})

describe('managed DSH process lifecycle', () => {
  let tempDir: string
  let readyScript: string
  let failingScript: string
  let silentScript: string

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'workbench-dsh-test-'))
    readyScript = join(tempDir, 'fake-dsh-ready.mjs')
    failingScript = join(tempDir, 'fake-dsh-fail.mjs')
    silentScript = join(tempDir, 'fake-dsh-silent.mjs')
    writeFileSync(
      readyScript,
      [
        "console.log('dsh web: http://127.0.0.1:41234/?token=managed-test-token')",
        "process.on('SIGTERM', () => process.exit(0))",
        'setInterval(() => {}, 1000)',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(
      failingScript,
      [
        "console.error('\\u001b[31mport bind failed at http://127.0.0.1:3080/?token=failure-secret\\u001b[0m')",
        'process.exit(3)',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(
      silentScript,
      ["process.on('SIGTERM', () => process.exit(0))", 'setInterval(() => {}, 1000)'].join('\n'),
      'utf8',
    )
    chmodSync(readyScript, 0o755)
    chmodSync(failingScript, 0o755)
    chmodSync(silentScript, 0o755)
  })

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('publishes the ready URL, owns the child, and stops it explicitly', async () => {
    const statuses: string[] = []
    const manager = new DshManager(
      (status) => statuses.push(status.state),
      {
        resolveLaunch: () => ({
          ok: true,
          launch: { command: process.execPath, args: [readyScript], env: process.env },
        }),
        startTimeoutMs: 5_000,
        stopTimeoutMs: 2_000,
      },
    )
    const started = await manager.start()
    expect(started.state).toBe('running')
    expect(started.url).toBe('http://127.0.0.1:41234/?token=managed-test-token')
    expect(started.pid).toBeTypeOf('number')
    expect(statuses).toEqual(['starting', 'running'])

    const pid = started.pid as number
    const stopped = await manager.stop()
    expect(stopped).toMatchObject({ state: 'stopped', url: null, pid: null })
    expect(manager.getStatus().state).toBe('stopped')
    expect(() => process.kill(pid, 0)).toThrow()
  })

  it('returns a redacted diagnostic when the child exits before printing a URL', async () => {
    const manager = new DshManager(() => {}, {
      resolveLaunch: () => ({
        ok: true,
        launch: { command: process.execPath, args: [failingScript], env: process.env },
      }),
      startTimeoutMs: 5_000,
      stopTimeoutMs: 1_000,
    })
    const result = await manager.start()
    expect(result.state).toBe('error')
    expect(result.url).toBeNull()
    expect(result.pid).toBeNull()
    expect(result.message).toContain('port bind failed')
    expect(result.message).toContain('token=<redacted>')
    expect(result.message).not.toContain('failure-secret')
  })

  it('resolves a pending start and clears its timeout when stopped during startup', async () => {
    const manager = new DshManager(() => {}, {
      resolveLaunch: () => ({
        ok: true,
        launch: { command: process.execPath, args: [silentScript], env: process.env },
      }),
      startTimeoutMs: 60_000,
      stopTimeoutMs: 2_000,
    })
    const pending = manager.start()
    const starting = manager.getStatus()
    expect(starting.state).toBe('starting')
    expect(starting.pid).toBeTypeOf('number')

    const stopped = await manager.stop()
    expect(stopped).toMatchObject({ state: 'stopped', url: null, pid: null })
    await expect(pending).resolves.toMatchObject({ state: 'stopped', url: null, pid: null })
    expect(() => process.kill(starting.pid as number, 0)).toThrow()
    expect(manager.getStatus().state).toBe('stopped')
  })
})

describe('DSH URL probing', () => {
  let server: Server
  let base: string

  beforeAll(async () => {
    server = createServer((req, res) => {
      const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
      if (pathname === '/ready') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end('<!doctype html><html><head><title>DeepSeek Harness</title></head><body><script>window.__DSH_BOOT__={};window.__DSH_BOOT_READY__=true</script></body></html>')
        return
      }
      if (pathname === '/login') {
        res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' })
        res.end('<html><head><title>Connect to this Host</title></head><body><script src="/dsh-device-pairing.js"></script></body></html>')
        return
      }
      if (pathname === '/token') {
        res.writeHead(303, {
          location: './',
          'set-cookie': 'dsh-auth-example=opaque; Path=/; HttpOnly; SameSite=Strict',
        })
        res.end()
        return
      }
      if (pathname === '/challenge') {
        res.writeHead(401, { 'content-type': 'text/plain' })
        res.end('authentication required')
        return
      }
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<html><head><title>Some other local app</title></head><body>hello</body></html>')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('missing test server address')
    base = `http://127.0.0.1:${address.port}`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('recognizes the authenticated DSH HTML shell', async () => {
    await expect(probeDshUrl(`${base}/ready`)).resolves.toMatchObject({ kind: 'ready' })
  })

  it('recognizes a valid startup-token exchange before reading a body', async () => {
    const result = await probeDshUrl(`${base}/token?token=test-secret`)
    expect(result.kind).toBe('ready')
  })

  it('distinguishes DSH requiring login from a non-DSH service', async () => {
    const auth = await probeDshUrl(`${base}/login`)
    expect(auth.kind).toBe('needs-auth')
    expect(auth.message).toContain('需要登录')

    const challenge = await probeDshUrl(`${base}/challenge`)
    expect(challenge.kind).toBe('not-dsh')
    expect(challenge.kind).not.toBe('unavailable')
  })

  it('rejects non-loopback candidates without making a network request', async () => {
    const result = await probeDshUrl('http://example.com/')
    expect(result.kind).toBe('not-dsh')
    expect(result.message).toContain('回环地址')
  })

  it('reports a refused loopback port as unavailable', async () => {
    const temporary = createServer()
    await new Promise<void>((resolve) => temporary.listen(0, '127.0.0.1', resolve))
    const address = temporary.address()
    if (!address || typeof address === 'string') throw new Error('missing temporary port')
    const closedPort = address.port
    await new Promise<void>((resolve) => temporary.close(() => resolve()))
    const result = await probeDshUrl(`http://127.0.0.1:${closedPort}/`, 1_000)
    expect(result.kind).toBe('unavailable')
  })

  it('limits discovery to the configured URL, DSH default port, and loopback DSH_WEB_URL', () => {
    expect(detectionCandidates('http://127.0.0.1:9000/', { DSH_WEB_URL: `${base}/` })).toEqual([
      'http://127.0.0.1:9000/',
      DEFAULT_DSH_WEB_URL,
      `${base}/`,
    ])
    expect(detectionCandidates(DEFAULT_DSH_WEB_URL, { DSH_WEB_URL: 'http://example.com/' })).toEqual([
      DEFAULT_DSH_WEB_URL,
    ])
  })
})

describe('DSH auto-start state compatibility', () => {
  it('defaults auto-start on and migrations mark older saved URLs as manual', () => {
    const initial = createInitialState('/tmp/work')
    expect(initial.dsh).toMatchObject({ source: null, autoStart: true, url: null })

    const legacy = JSON.parse(JSON.stringify(toPersistedState(initial))) as Record<string, unknown>
    legacy.dsh = { url: 'http://127.0.0.1:3080/', sessionId: 'existing' }
    expect(isValidPersistedState(legacy)).toBe(true)
    const hydrated = fromPersistedState(legacy as never)
    expect(hydrated.dsh).toMatchObject({
      url: 'http://127.0.0.1:3080/',
      sessionId: 'existing',
      source: 'manual',
      autoStart: true,
    })
  })

  it('tracks managed ownership without losing the workspace auto-start preference', () => {
    let state = createInitialState('/tmp/work')
    state = workbenchReducer(state, { type: 'setDshSession', sessionId: 's1' })
    state = workbenchReducer(state, {
      type: 'setDshUrl',
      url: 'http://127.0.0.1:40100/?token=secret',
      source: 'managed',
    })
    expect(state.dsh).toMatchObject({ source: 'managed', sessionId: null, autoStart: true })
    state = workbenchReducer(state, { type: 'setDshSession', sessionId: 's2' })
    // A runtime running event for the same managed URL must not clear selection.
    state = workbenchReducer(state, {
      type: 'setDshUrl',
      url: 'http://127.0.0.1:40100/?token=secret',
      source: 'managed',
    })
    expect(state.dsh.sessionId).toBe('s2')
    state = workbenchReducer(state, {
      type: 'setDshUrl',
      url: 'http://127.0.0.1:40200/?token=restarted',
      source: 'managed',
      preserveSession: true,
    })
    expect(state.dsh.url).toBe('http://127.0.0.1:40200/?token=restarted')
    expect(state.dsh.sessionId).toBe('s2')
    state = workbenchReducer(state, {
      type: 'setDshUrl',
      url: 'http://127.0.0.1:40300/',
      source: 'manual',
    })
    expect(state.dsh.sessionId).toBeNull()
    state = workbenchReducer(state, {
      type: 'setDshUrl',
      url: 'http://127.0.0.1:40200/?token=restarted',
      source: 'managed',
      preserveSession: true,
    })
    state = workbenchReducer(state, { type: 'setDshSession', sessionId: 's2' })
    state = workbenchReducer(state, { type: 'setDshAutoStart', enabled: false })
    state = workbenchReducer(state, { type: 'setDshUrl', url: null })
    expect(state.dsh).toMatchObject({ url: null, source: null, sessionId: null, autoStart: false })
  })
})
