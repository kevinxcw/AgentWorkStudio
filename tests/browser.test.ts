import { EventEmitter } from 'node:events'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  browserAddressMessage,
  isSafeBrowserUrl,
  parseBrowserAddress,
  safeBrowserUrl,
} from '../src/shared/browserAddress'
import {
  createInitialState,
  fromPersistedState,
  isValidPersistedState,
  migratePersistedState,
  toPersistedState,
  workbenchReducer,
} from '../src/client/ui/state/workbench'
import { automaticPaneTitle } from '../src/client/ui/state/windowPresentation'
import { browserHandoffCommand, openBrowserHandoff } from '../src/host/openUrl'
import { WorkbenchHost } from '../src/host/workbenchHost'

const cleanup: string[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((path) => fs.rm(path, { recursive: true, force: true })))
})

describe('browser address policy', () => {
  it('normalizes bare hosts to HTTPS and canonicalizes accepted addresses', () => {
    expect(parseBrowserAddress(' example.com/docs?q=a#b ')).toEqual({
      ok: true,
      url: 'https://example.com/docs?q=a#b',
      title: 'example.com',
    })
    expect(parseBrowserAddress('localhost:3000/path')).toEqual({
      ok: true,
      url: 'https://localhost:3000/path',
      title: 'localhost',
    })
    expect(parseBrowserAddress('http://127.0.0.1:8080/health')).toMatchObject({
      ok: true,
      url: 'http://127.0.0.1:8080/health',
    })
    expect(parseBrowserAddress('HTTPS://Example.COM/a/../b')).toMatchObject({
      ok: true,
      url: 'https://example.com/b',
    })
  })

  it('refuses non-HTTP schemes, embedded credentials and the DSH application origin', () => {
    expect(parseBrowserAddress('')).toEqual({ ok: false, reason: 'empty' })
    expect(parseBrowserAddress('   ')).toEqual({ ok: false, reason: 'empty' })
    for (const input of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,hello',
      'chrome://settings',
      'microsoft-edge://example.com',
    ]) {
      expect(parseBrowserAddress(input)).toEqual({ ok: false, reason: 'protocol' })
    }
    expect(parseBrowserAddress('https://user:secret@example.com/')).toEqual({
      ok: false,
      reason: 'credentials',
    })
    expect(parseBrowserAddress('https://example.com/', 'http://127.0.0.1:55880')).toEqual({
      ok: true,
      url: 'https://example.com/',
      title: 'example.com',
    })
    expect(parseBrowserAddress('http://127.0.0.1:55880/agent-work-studio/api/bootstrap', 'http://127.0.0.1:55880'))
      .toEqual({ ok: false, reason: 'application-origin' })
    expect(parseBrowserAddress('https://example.com/', 'not-a-url')).toMatchObject({ ok: true })
  })

  it('only accepts canonical persisted URLs and provides readable failures', () => {
    expect(isSafeBrowserUrl('https://example.com/')).toBe(true)
    expect(isSafeBrowserUrl('https://example.com')).toBe(false)
    expect(isSafeBrowserUrl('file:///tmp/a')).toBe(false)
    expect(isSafeBrowserUrl(`https://example.com/${'a'.repeat(17 * 1024)}`)).toBe(false)
    expect(safeBrowserUrl('example.com/a')).toBe('https://example.com/a')
    expect(safeBrowserUrl('javascript:alert(1)')).toBeUndefined()
    expect(browserAddressMessage('protocol')).toContain('HTTP')
    expect(browserAddressMessage('credentials')).toContain('密码')
  })
})

describe('browser window state', () => {
  it('creates, updates and restores a browser window with a canonical saved URL', () => {
    let state = createInitialState('/tmp/home')
    const anchor = Object.keys(state.panes)[0]
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'browser', url: 'https://example.com/' },
      placement: { targetPaneId: anchor, zone: 'right' },
    })
    const paneId = state.focusedPaneId!
    const app = state.apps[state.panes[paneId].appId]
    expect(app).toMatchObject({ kind: 'browser', browserUrl: 'https://example.com/' })

    state = workbenchReducer(state, { type: 'setBrowserUrl', paneId, url: 'https://example.org/a' })
    expect(state.apps[app.id].browserUrl).toBe('https://example.org/a')
    const invalid = workbenchReducer(state, { type: 'setBrowserUrl', paneId, url: 'file:///etc/passwd' })
    expect(invalid).toBe(state)
    const unchanged = workbenchReducer(state, { type: 'setBrowserUrl', paneId, url: 'https://example.org/a' })
    expect(unchanged).toBe(state)

    expect(automaticPaneTitle(state, paneId)).toBe('浏览器 · example.org')
    const snapshot = toPersistedState(state)
    expect(isValidPersistedState(snapshot)).toBe(true)
    expect(fromPersistedState(snapshot).apps[app.id].browserUrl).toBe('https://example.org/a')
    expect(persistedWithUrl(snapshot, 'javascript:alert(1)')).toBe(false)
    expect(persistedWithUrl(snapshot, 'https://user:pw@example.org/')).toBe(false)
    expect(persistedWithUrl(snapshot, 'https://example.org')).toBe(false)
  })

  it('supports a blank start page and refuses malformed browser specs', () => {
    let state = createInitialState('/tmp/home')
    state = workbenchReducer(state, { type: 'createWindow', spec: { kind: 'browser' } })
    const paneId = state.focusedPaneId!
    const app = state.apps[state.panes[paneId].appId]
    expect(app.kind).toBe('browser')
    expect(app.browserUrl).toBeUndefined()
    expect(automaticPaneTitle(state, paneId)).toBe('浏览器')
    expect(isValidPersistedState(toPersistedState(state))).toBe(true)

    const before = state
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'browser', url: 'javascript:alert(1)' },
    })
    expect(state).toBe(before)
  })

  it('migrates schema 8, schema 9 and schema 10 to schema 11 while preserving every existing window', () => {
    let state = createInitialState('/tmp/home')
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'browser', url: 'https://example.com/' },
    })
    const current = toPersistedState(state)
    const legacy: Record<string, unknown> = JSON.parse(JSON.stringify(current))
    legacy.schemaVersion = 8
    const migrated = migratePersistedState(legacy)!
    expect(migrated.schemaVersion).toBe(12)
    expect(migrated.pages).toEqual(current.pages)
    expect(migrated.apps).toEqual(current.apps)
    expect(migrated.documents).toEqual(current.documents)
    expect(migrated.paneUi).toEqual(current.paneUi)
    expect(isValidPersistedState(migrated)).toBe(true)

    const oldWithoutBrowser = createInitialState('/tmp/home')
    const migratedPlain = migratePersistedState({
      ...toPersistedState(oldWithoutBrowser),
      schemaVersion: 8,
    })
    expect(migratedPlain?.schemaVersion).toBe(12)

    const schemaNine: Record<string, unknown> = { ...current, schemaVersion: 9 }
    const migratedNine = migratePersistedState(schemaNine)
    expect(migratedNine?.schemaVersion).toBe(12)
    expect(migratedNine?.apps).toEqual(current.apps)
  })
})

describe('safe external handoff to Edge', () => {
  it('builds no-shell commands for the default browser and Edge', () => {
    const url = 'https://example.com/login?next=%2Fhome'
    expect(browserHandoffCommand(url, 'edge', 'darwin')).toEqual({
      command: '/usr/bin/open',
      args: ['-a', 'Microsoft Edge', url],
    })
    expect(browserHandoffCommand(url, 'default', 'darwin')).toEqual({
      command: '/usr/bin/open',
      args: [url],
    })
    expect(browserHandoffCommand(url, 'default', 'linux')).toEqual({
      command: 'xdg-open',
      args: [url],
    })
    expect(() => browserHandoffCommand('file:///tmp/a', 'edge', 'darwin')).toThrow()
    expect(() => browserHandoffCommand('https://example.com', 'edge', 'darwin')).toThrow()
    expect(() => browserHandoffCommand('https://user:pw@example.com/', 'default', 'darwin')).toThrow()
  })

  it('reports spawn failure and otherwise detaches the launched process', async () => {
    let unrefCalled = false
    const launched: unknown[][] = []
    const okLaunch: any = (command: string, args: string[]) => {
      launched.push([command, args])
      const child = new EventEmitter() as any
      child.unref = () => { unrefCalled = true }
      queueMicrotask(() => child.emit('spawn'))
      return child
    }
    await expect(openBrowserHandoff('https://example.com/', 'edge', 'darwin', okLaunch)).resolves.toBeUndefined()
    expect(launched).toEqual([['/usr/bin/open', ['-a', 'Microsoft Edge', 'https://example.com/']]])
    expect(unrefCalled).toBe(true)

    const failedLaunch: any = () => {
      const child = new EventEmitter() as any
      child.unref = () => undefined
      queueMicrotask(() => child.emit('error', new Error('spawn msedge ENOENT')))
      return child
    }
    await expect(openBrowserHandoff('https://example.com/', 'edge', 'darwin', failedLaunch))
      .rejects.toThrow('无法在 Edge 打开')
  })

  it('validates the Host handoff route before invoking the launcher', async () => {
    const directory = await fs.mkdtemp(join(tmpdir(), 'agent-work-studio-browser-'))
    cleanup.push(directory)
    const calls: Array<[string, string]> = []
    const host = new WorkbenchHost({
      root: directory,
      home: directory,
      stateDir: join(directory, 'state'),
      openUrl: async (url, target) => { calls.push([url, target]) },
    })
    await expect(host.handle('browser/open-external', {
      url: 'https://example.com/login',
      target: 'edge',
    })).resolves.toEqual({ opened: true })
    expect(calls).toEqual([['https://example.com/login', 'edge']])
    await expect(host.handle('browser/open-external', {
      url: 'file:///etc/passwd',
      target: 'edge',
    })).rejects.toThrow('HTTP(S)')
    await expect(host.handle('browser/open-external', {
      url: 'https://example.com/',
      target: 'firefox',
    })).rejects.toThrow('目标无效')
    expect(calls).toHaveLength(1)
    host.dispose()
  })
})

function persistedWithUrl(
  snapshot: ReturnType<typeof toPersistedState>,
  url: string,
): boolean {
  const app = Object.values(snapshot.apps).find((candidate) => candidate.kind === 'browser')!
  return isValidPersistedState({
    ...snapshot,
    apps: { ...snapshot.apps, [app.id]: { ...app, browserUrl: url } },
  })
}
