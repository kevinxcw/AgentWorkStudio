import { EventEmitter } from 'node:events'
import { request as httpRequest } from 'node:http'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isHtmlPath, localFileKind } from '../src/shared/fileKinds'
import {
  createInitialState,
  fromPersistedState,
  isValidPersistedState,
  toPersistedState,
  workbenchReducer,
} from '../src/client/ui/state/workbench'
import { automaticPaneTitle } from '../src/client/ui/state/windowPresentation'
import {
  requestHtmlPreviewRefresh,
  subscribeHtmlPreviewRefresh,
} from '../src/client/ui/state/htmlPreviewRefresh'
import { HtmlPreviewServer } from '../src/host/htmlPreview'
import { WorkbenchHost } from '../src/host/workbenchHost'

const cleanup: Array<{ path: string; host?: WorkbenchHost; server?: HtmlPreviewServer }> = []

afterEach(async () => {
  for (const entry of cleanup.splice(0)) {
    entry.host?.dispose()
    entry.server?.dispose()
    await fs.rm(entry.path, { recursive: true, force: true })
  }
})

async function tempDir(): Promise<string> {
  const path = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'agent-work-studio-html-preview-')))
  cleanup.push({ path })
  return path
}

function fakeLaunch(opened: string[]): any {
  return (_command: string, args: string[]) => {
    opened.push(args[args.length - 1])
    const child = new EventEmitter() as any
    child.unref = () => undefined
    queueMicrotask(() => child.emit('spawn'))
    return child
  }
}

function rawStatus(origin: string, path: string, method = 'GET'): Promise<number> {
  const url = new URL(origin)
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      { hostname: url.hostname, port: url.port, path, method },
      (response) => {
        response.resume()
        response.on('end', () => resolve(response.statusCode ?? 0))
      },
    )
    request.on('error', reject)
    request.end()
  })
}

describe('local HTML preview file classification', () => {
  it('routes .html/.htm case-insensitively to preview and leaves related files alone', () => {
    expect(isHtmlPath('/site/index.html')).toBe(true)
    expect(isHtmlPath('/site/INDEX.HTM')).toBe(true)
    expect(isHtmlPath('/site/page.xhtml')).toBe(false)
    expect(isHtmlPath('/site/.html')).toBe(false)
    expect(localFileKind('/site/index.html')).toBe('html')
    expect(localFileKind('/site/index.htm')).toBe('html')
    expect(localFileKind('/site/app.js')).toBe('text')
  })
})

describe('HtmlPreviewServer', () => {
  it('serves the page and its relative assets from loopback with no-store headers', async () => {
    const base = await tempDir()
    const project = join(base, 'project')
    await fs.mkdir(join(project, 'pics'), { recursive: true })
    await fs.mkdir(join(project, 'docs'), { recursive: true })
    const htmlPath = join(project, 'index.html')
    const initialHtml = '<!doctype html><link rel="stylesheet" href="styles.css"><img src="pics/pixel.svg"><script src="app.js"></script>'
    await fs.writeFile(htmlPath, initialHtml, 'utf8')
    await fs.writeFile(join(project, 'styles.css'), 'body{color:red}', 'utf8')
    await fs.writeFile(join(project, 'app.js'), 'window.loaded = true', 'utf8')
    await fs.writeFile(join(project, 'pics', 'pixel.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8')
    await fs.writeFile(join(project, 'docs', 'index.html'), '<h1>Docs</h1>', 'utf8')
    await fs.writeFile(join(project, 'docs', 'data.json'), '{"ok":true}', 'utf8')

    const server = new HtmlPreviewServer()
    cleanup[cleanup.length - 1].server = server
    const url = await server.register(htmlPath)
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/html-preview\/[^/]+\/[a-f0-9]+\/index\.html$/u)
    expect(url).not.toContain(encodeURI(project))

    const page = await fetch(url)
    expect(page.status).toBe(200)
    expect(await page.text()).toBe(initialHtml)
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(page.headers.get('cache-control')).toBe('no-store')
    expect(page.headers.get('x-content-type-options')).toBe('nosniff')
    expect(page.headers.get('referrer-policy')).toBe('no-referrer')

    const css = await fetch(new URL('styles.css', url))
    expect(css.status).toBe(200)
    expect(css.headers.get('content-type')).toBe('text/css; charset=utf-8')
    expect(await css.text()).toBe('body{color:red}')

    const script = await fetch(new URL('app.js', url))
    expect(script.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    const image = await fetch(new URL('pics/pixel.svg', url))
    expect(image.headers.get('content-type')).toBe('image/svg+xml')

    const directory = await fetch(new URL('docs/', url), { redirect: 'manual' })
    expect(directory.status).toBe(200)
    expect(await directory.text()).toBe('<h1>Docs</h1>')
    const noSlash = await fetch(new URL('docs', url), { redirect: 'manual' })
    expect(noSlash.status).toBe(308)
    expect(noSlash.headers.get('location')).toBe('/html-preview/' + new URL(url).pathname.split('/')[2] + '/' + new URL(url).pathname.split('/')[3] + '/docs/')
    const data = await fetch(new URL('docs/data.json', url))
    expect(data.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(await data.json()).toEqual({ ok: true })

    // Refreshing reads the current bytes from disk; no stale response cache.
    await fs.writeFile(htmlPath, '<h1>Updated</h1>', 'utf8')
    expect(await (await fetch(url)).text()).toBe('<h1>Updated</h1>')

    const head = await fetch(url, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe('16')
    expect(await head.text()).toBe('')

    const range = await fetch(url, { headers: { range: 'bytes=0-4' } })
    expect(range.status).toBe(206)
    expect(range.headers.get('content-range')).toBe('bytes 0-4/16')
    expect(await range.text()).toBe('<h1>U')
    const badRange = await fetch(url, { headers: { range: 'bytes=99-100' } })
    expect(badRange.status).toBe(416)
    expect(badRange.headers.get('content-range')).toBe('bytes */16')
  })

  it('rejects traversal, hidden files, symlink escapes, writes and unregistered URLs', async () => {
    const base = await tempDir()
    const project = join(base, 'project')
    const outside = join(base, 'outside')
    await fs.mkdir(project, { recursive: true })
    await fs.mkdir(outside, { recursive: true })
    await fs.mkdir(join(project, '.hidden'), { recursive: true })
    await fs.mkdir(join(project, 'empty'), { recursive: true })
    const htmlPath = join(project, 'index.html')
    await fs.writeFile(htmlPath, '<p>ok</p>', 'utf8')
    await fs.writeFile(join(project, '.env'), 'SECRET=1', 'utf8')
    await fs.writeFile(join(project, '.hidden', 'secret.txt'), 'hidden', 'utf8')
    await fs.writeFile(join(outside, 'secret.txt'), 'outside', 'utf8')
    await fs.symlink(join(outside, 'secret.txt'), join(project, 'escape.txt'))
    await fs.symlink(outside, join(project, 'escape-dir'))

    const server = new HtmlPreviewServer()
    cleanup[cleanup.length - 1].server = server
    const url = await server.register(htmlPath)
    const parsed = new URL(url)
    const basePath = parsed.pathname.slice(0, parsed.pathname.lastIndexOf('/') + 1)

    for (const suffix of [
      '.env',
      '.hidden/secret.txt',
      '%2e%2e/outside/secret.txt',
      '..%2foutside%2fsecret.txt',
      '%2e%2e%2foutside%2fsecret.txt',
      'sub/%2e%2e/%2e%2e/%2e%2e/outside/secret.txt',
      'escape.txt',
      'escape-dir/secret.txt',
      'empty/',
      'missing.html',
      '%00index.html',
    ]) {
      expect(await rawStatus(parsed.origin, `${basePath}${suffix}`), suffix).toBe(404)
    }

    const wrongToken = new URL(url)
    wrongToken.pathname = wrongToken.pathname.replace(
      /^(\/html-preview\/)[^/]+\//u,
      '$1wrong-token/',
    )
    expect((await fetch(wrongToken)).status).toBe(404)

    const post = await fetch(url, { method: 'POST', body: 'changed' })
    expect(post.status).toBe(405)
    expect(post.headers.get('allow')).toBe('GET, HEAD')
    expect(await fs.readFile(htmlPath, 'utf8')).toBe('<p>ok</p>')

    await expect(server.register(join(project, '.env'))).rejects.toThrow('.html')
    await expect(server.register(join(project, 'missing.html'))).rejects.toThrow()
  })

  it('clamps oversized registered pages and rejects non-files', async () => {
    const base = await tempDir()
    await fs.writeFile(join(base, 'big.html'), '<p>too big</p>', 'utf8')
    await fs.mkdir(join(base, 'folder.html'))
    const server = new HtmlPreviewServer({ maxFileBytes: 8 })
    cleanup[cleanup.length - 1].server = server
    await expect(server.register(join(base, 'big.html'))).rejects.toThrow('64 MB')
    await expect(server.register(join(base, 'folder.html'))).rejects.toThrow('普通文件')
  })
})

describe('HTML preview Host routes and default browser handoff', () => {
  it('registers HTML via the Host API and maps the current preview URL back to the saved file', async () => {
    const base = await tempDir()
    const project = join(base, 'project')
    await fs.mkdir(join(project, 'pages'), { recursive: true })
    const htmlPath = join(project, 'index.html')
    const aboutPath = join(project, 'pages', 'about.html')
    await fs.writeFile(htmlPath, '<h1>Home</h1>', 'utf8')
    await fs.writeFile(aboutPath, '<h1>About</h1>', 'utf8')
    await fs.writeFile(join(project, 'notes.txt'), 'not html', 'utf8')
    const openedPaths: string[] = []
    const handedUrls: Array<[string, string]> = []
    const host = new WorkbenchHost({
      root: project,
      home: project,
      stateDir: join(base, 'state'),
      documents: { launch: fakeLaunch(openedPaths) },
      openUrl: async (url, target) => {
        handedUrls.push([url, target])
      },
    })
    cleanup[cleanup.length - 1].host = host

    const opened = await host.handle('html-preview/open', { path: htmlPath }) as { url: string }
    await expect(fetch(opened.url).then((response) => response.text())).resolves.toBe('<h1>Home</h1>')
    await expect(host.handle('html-preview/open', { path: join(project, 'notes.txt') }))
      .rejects.toThrow('.html')
    await expect(host.handle('html-preview/open', { path: join(project, 'missing.html') }))
      .rejects.toThrow()

    await expect(host.handle('html-preview/open-external', {
      path: htmlPath,
      url: opened.url,
    })).resolves.toEqual({ opened: true, local: true })
    expect(openedPaths[0]).toBe(htmlPath)

    const aboutUrl = new URL('pages/about.html', opened.url).href
    await expect(host.handle('html-preview/open-external', {
      path: htmlPath,
      url: aboutUrl,
    })).resolves.toEqual({ opened: true, local: true })
    expect(openedPaths[1]).toBe(aboutPath)
    await expect(host.handle('html-preview/resolve', { url: aboutUrl }))
      .resolves.toEqual({ path: aboutPath })
    await expect(host.handle('html-preview/resolve', { url: 'https://example.com/' }))
      .resolves.toEqual({ path: null })
    await expect(host.handle('html-preview/resolve', { url: 'javascript:alert(1)' }))
      .resolves.toEqual({ path: null })

    await expect(host.handle('html-preview/open-external', {
      path: htmlPath,
      url: 'https://example.com/docs',
    })).resolves.toEqual({ opened: true, local: false })
    expect(handedUrls).toEqual([['https://example.com/docs', 'default']])

    await expect(host.handle('html-preview/open-external', { path: htmlPath }))
      .resolves.toEqual({ opened: true, local: true })
    expect(openedPaths[2]).toBe(htmlPath)
    await expect(host.handle('html-preview/open-external', {
      path: join(project, 'notes.txt'),
    })).rejects.toThrow('.html')

    host.dispose()
    cleanup[cleanup.length - 1].host = undefined
    await expect(fetch(opened.url)).rejects.toThrow()
  })
})

describe('HTML preview window state', () => {
  const HOME = '/tmp/home'
  const at = (name: string): string => `${HOME}/${name}`

  it('opens HTML in an in-workbench browser preview without creating a text buffer', () => {
    let state = createInitialState(HOME)
    const editor = Object.keys(state.panes).find(
      (paneId) => state.apps[state.panes[paneId].appId]?.kind === 'editor',
    )!
    const path = at('site/index.html')
    state = workbenchReducer(state, {
      type: 'openFileSmart',
      fromPaneId: editor,
      path,
    })
    const previewPaneId = state.focusedPaneId!
    const previewApp = state.apps[state.panes[previewPaneId].appId]
    expect(previewApp).toMatchObject({
      kind: 'browser',
      htmlPath: path,
      directory: at('site'),
    })
    expect(previewApp.browserUrl).toBeUndefined()
    expect(state.documents[path]).toBeUndefined()
    expect(state.panes[previewPaneId].id).toBe(previewPaneId)
    expect(automaticPaneTitle(state, previewPaneId)).toBe('HTML 预览 · index.html')

    const snapshot = toPersistedState(state)
    expect(snapshot.schemaVersion).toBe(12)
    expect(isValidPersistedState(snapshot)).toBe(true)
    expect(fromPersistedState(snapshot).apps[previewApp!.id].htmlPath).toBe(path)

    const appCount = Object.keys(state.apps).length
    state = workbenchReducer(state, {
      type: 'openFileSmart',
      fromPaneId: editor,
      path,
    })
    expect(Object.keys(state.apps)).toHaveLength(appCount)
    expect(state.focusedPaneId).toBe(previewPaneId)
    expect(state.documents[path]).toBeUndefined()

    state = workbenchReducer(state, { type: 'toggleCollapsed', paneId: previewPaneId })
    expect(state.collapsedPaneIds).toContain(previewPaneId)
    state = workbenchReducer(state, { type: 'openFileSmart', fromPaneId: editor, path })
    expect(state.collapsedPaneIds).not.toContain(previewPaneId)
    expect(state.focusedPaneId).toBe(previewPaneId)

    expect(workbenchReducer(state, {
      type: 'setBrowserUrl',
      paneId: previewPaneId,
      url: 'https://example.com/',
    })).toBe(state)
  })

  it('keeps a separate preview per HTML file and opens linked HTML through the preview path', () => {
    let state = createInitialState(HOME)
    const editor = Object.keys(state.panes).find(
      (paneId) => state.apps[state.panes[paneId].appId]?.kind === 'editor',
    )!
    state = workbenchReducer(state, {
      type: 'openLinkedFile',
      fromPaneId: editor,
      path: at('site/index.html'),
    })
    const firstPane = state.focusedPaneId!
    expect(state.apps[state.panes[firstPane].appId]).toMatchObject({ kind: 'browser' })
    state = workbenchReducer(state, {
      type: 'openLinkedFile',
      fromPaneId: editor,
      path: at('site/about.html'),
    })
    const secondPane = state.focusedPaneId!
    expect(secondPane).not.toBe(firstPane)
    const browserPreviews = Object.values(state.apps).filter(
      (app) => app.kind === 'browser' && app.htmlPath,
    )
    expect(browserPreviews).toHaveLength(2)
    expect(state.documents[at('site/about.html')]).toBeUndefined()
  })

  it('opens explicit source in the existing editor or creates one beside the preview', () => {
    let state = createInitialState(HOME)
    const editor = Object.keys(state.panes).find(
      (paneId) => state.apps[state.panes[paneId].appId]?.kind === 'editor',
    )!
    const path = at('site/index.html')
    state = workbenchReducer(state, { type: 'openFileSmart', fromPaneId: editor, path })
    const previewPane = state.focusedPaneId!
    state = workbenchReducer(state, {
      type: 'openFileSource',
      fromPaneId: previewPane,
      path,
    })
    expect(state.focusedPaneId).toBe(editor)
    expect(state.apps[state.panes[editor].appId]).toMatchObject({ kind: 'editor', filePath: path })
    expect(state.documents[path]).toBeDefined()

    state = workbenchReducer(state, { type: 'closePane', paneId: editor })
    expect(state.panes[editor]).toBeUndefined()
    state = workbenchReducer(state, {
      type: 'openFileSource',
      fromPaneId: previewPane,
      path,
    })
    const rebuiltPane = state.focusedPaneId!
    expect(rebuiltPane).not.toBe(previewPane)
    expect(state.apps[state.panes[rebuiltPane].appId]).toMatchObject({ kind: 'editor', filePath: path })
    expect(state.documents[path]).toBeDefined()
  })

  it('accepts only complete HTML preview specs and rejects malformed persisted browser apps', () => {
    let state = createInitialState(HOME)
    const anchor = Object.keys(state.panes)[0]
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'browser', htmlPath: at('site/index.html'), directory: at('site') },
      placement: { targetPaneId: anchor, zone: 'right' },
    })
    const createdPane = state.focusedPaneId!
    expect(state.apps[state.panes[createdPane].appId]).toMatchObject({
      kind: 'browser',
      htmlPath: at('site/index.html'),
    })

    const before = state
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'browser', url: 'https://example.com/', htmlPath: at('site/other.html'), directory: at('site') },
    })
    expect(state).toBe(before)
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'browser', htmlPath: at('site/script.js'), directory: at('site') },
    })
    expect(state).toBe(before)
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'browser', htmlPath: at('site/index.html') },
    })
    expect(state).toBe(before)

    const snapshot = toPersistedState(state)
    const previewApp = Object.values(snapshot.apps).find((app) => app.htmlPath)!
    expect(isValidPersistedState({
      ...snapshot,
      apps: { ...snapshot.apps, [previewApp.id]: { ...previewApp, htmlPath: at('site/script.js') } },
    })).toBe(false)
    expect(isValidPersistedState({
      ...snapshot,
      apps: {
        ...snapshot.apps,
        [previewApp.id]: { ...previewApp, browserUrl: 'https://example.com/' },
      },
    })).toBe(false)
  })

  it('delivers transient refresh events only to subscribers of the same HTML path', () => {
    let first = 0
    let second = 0
    const unsubscribeFirst = subscribeHtmlPreviewRefresh(at('a.html'), () => {
      first += 1
    })
    const unsubscribeSecond = subscribeHtmlPreviewRefresh(at('b.html'), () => {
      second += 1
    })
    requestHtmlPreviewRefresh(at('a.html'))
    requestHtmlPreviewRefresh(at('a.html'))
    expect([first, second]).toEqual([2, 0])
    unsubscribeFirst()
    requestHtmlPreviewRefresh(at('a.html'))
    expect([first, second]).toEqual([2, 0])
    unsubscribeSecond()
  })
})
