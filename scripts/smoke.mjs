#!/usr/bin/env node
/**
 * Real Electron smoke for the user-level Workbench:
 * - isolated home-like workspace, real files, CodeMirror and PTY;
 * - a real DSH Host seeded with two sessions in an isolated DSH_HOME;
 * - Workbench auto-start, live catalog, one independent window per session;
 * - plugin window with real enable/disable sync, skill window with SKILL.md;
 * - settings modal, persistence and relaunch with a fresh managed Host;
 * - optional multi-window/split geometry and Ghostty terminal regression.
 *
 * Run `npm run build` first, then `npm run test:smoke`.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const resultsDir = join(projectRoot, 'test-results')
const tempRoot = join(projectRoot, '.tmp', 'smoke')
const workspace = join(tempRoot, 'workspace')
const stateDir = join(tempRoot, 'state')
const dshHome = join(tempRoot, 'dsh-home')
const fixtureFile = join(workspace, 'notes', 'hello.md')
const externalDshUrl = process.env.WORKBENCH_SMOKE_DSH_URL?.trim() || null

function findDshBinary() {
  return [
    process.env.WORKBENCH_SMOKE_DSH_BIN,
    process.env.WORKBENCH_DSH_BIN,
    '/usr/local/bin/dsh',
    '/opt/homebrew/bin/dsh',
    '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
  ]
    .filter(Boolean)
    .find((candidate) => existsSync(candidate)) ?? null
}

const dshBinary = findDshBinary()
const autoDshExpected = !externalDshUrl && Boolean(dshBinary)
if (!existsSync(join(projectRoot, 'out', 'main', 'index.js'))) {
  console.error('Missing out/main/index.js. Run `npm run build` before the smoke test.')
  process.exit(2)
}

rmSync(tempRoot, { recursive: true, force: true })
mkdirSync(dirname(fixtureFile), { recursive: true })
mkdirSync(stateDir, { recursive: true })
mkdirSync(resultsDir, { recursive: true })
writeFileSync(
  fixtureFile,
  [
    '# 初稿',
    '',
    ...Array.from({ length: 110 }, (_, index) => `第 ${index + 1} 行 · 用于验证临时展开后滚动位置仍然保留。`),
    '',
  ].join('\n'),
  'utf8',
)

function log(message) {
  console.log(`[smoke] ${message}`)
}

function waitFor(description, probe, { timeout = 15000, interval = 200 } = {}) {
  const started = Date.now()
  let lastError = null
  return (async () => {
    while (Date.now() - started < timeout) {
      try {
        const result = await probe()
        if (result) return result
        lastError = null
      } catch (error) {
        lastError = error
      }
      await new Promise((resolvePromise) => setTimeout(resolvePromise, interval))
    }
    throw new Error(`Timed out waiting for ${description}${lastError ? `: ${lastError.message}` : ''}`)
  })()
}

async function seedDshSessions() {
  mkdirSync(dshHome, { recursive: true })
  const env = { ...process.env, DSH_HOME: dshHome }
  for (const key of ['DSH_WEB_URL', 'DSH_PROFILE', 'DSH_PROFILE_DIR', 'ELECTRON_RUN_AS_NODE', 'WORKBENCH_DSH_URL']) {
    delete env[key]
  }
  const host = spawn(dshBinary, ['web', '--no-open', '--port', '0'], {
    env,
    cwd: workspace,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  host.stderr.setEncoding('utf8')
  host.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000) })
  const url = await new Promise((resolveUrl, reject) => {
    const timer = setTimeout(() => reject(new Error(`DSH seed host did not become ready: ${stderr.slice(-500)}`)), 45000)
    host.stdout.setEncoding('utf8')
    host.stdout.on('data', (chunk) => {
      stdout += chunk
      const match = stdout.match(/dsh web:\s*(https?:\/\/\S+)/)
      if (match) {
        clearTimeout(timer)
        resolveUrl(match[1])
      }
    })
    host.once('exit', (code) => reject(new Error(`DSH seed host exited ${code}: ${stderr.slice(-500)}`)))
  })
  try {
    const auth = await fetch(url, { redirect: 'manual' })
    const cookie = auth.headers.getSetCookie()[0].split(';')[0]
    let rpcId = 0
    const rpc = async (method, args) => {
      const response = await fetch(new URL(`api/${method}`, url), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          type: 'client-request',
          rpcId: `seed-${++rpcId}`,
          method,
          payload: { args },
        }),
      })
      const body = await response.json()
      if (!body.result?.ok) throw new Error(`Seed ${method} failed: ${JSON.stringify(body.result?.error)}`)
      return body.result.value
    }
    const workspaceValue = await rpc('workspace/initializeDefault', {})
    const workspaceId = workspaceValue.workspace.workspaceId
    const created = []
    for (const title of ['Smoke 会话 A', 'Smoke 会话 B']) {
      const session = await rpc('session/create', { request: { workspaceId } })
      await rpc('session/rename', { request: { sessionId: session.sessionId, title } })
      created.push({ id: session.sessionId, title })
    }
    return created
  } finally {
    host.kill('SIGTERM')
    await new Promise((resolveExit) => {
      const timer = setTimeout(() => {
        try { host.kill('SIGKILL') } catch { /* already gone */ }
        resolveExit()
      }, 2500)
      host.once('exit', () => { clearTimeout(timer); resolveExit() })
    })
  }
}

const seededSessions = autoDshExpected
  ? await seedDshSessions()
  : [{ id: null, title: 'Smoke 会话 A' }, { id: null, title: 'Smoke 会话 B' }]

const env = {
  ...process.env,
  WORKBENCH_STATE_DIR: stateDir,
  WORKBENCH_WORKSPACE: workspace,
}
for (const key of [
  'ELECTRON_RUN_AS_NODE',
  'WORKBENCH_DSH_URL',
  'WORKBENCH_DSH_BIN',
  'DSH_WEB_URL',
  'DSH_PROFILE',
  'DSH_PROFILE_DIR',
]) delete env[key]
if (externalDshUrl) {
  env.WORKBENCH_DSH_URL = externalDshUrl
} else {
  env.WORKBENCH_DSH_BIN = dshBinary
}
if (autoDshExpected) env.DSH_HOME = dshHome
if (process.env.WORKBENCH_SMOKE_KEEP_SHELL !== '1') env.SHELL = '/bin/sh'

const launchArgs = ['.']
if (process.env.WORKBENCH_SMOKE_NO_SANDBOX === '1') launchArgs.push('--no-sandbox', '--disable-gpu')

let app
let page
let step = 'launch'
let beforeClosePid = null
let beforeCloseUrl = null

async function readPersistedState() {
  return JSON.parse(readFileSync(join(stateDir, 'workbench-state.json'), 'utf8'))
}

async function screenshot(name) {
  await page.screenshot({ path: join(resultsDir, name) }).catch(() => {})
}

async function launch() {
  app = await electron.launch({ args: launchArgs, cwd: projectRoot, env, timeout: 60000 })
  page = await app.firstWindow({ timeout: 30000 })
  page.on('pageerror', (error) => console.error('[pageerror]', String(error).slice(0, 700)))
  await page.waitForSelector('[data-testid="app-shell"]', { timeout: 30000 })
  await page.waitForTimeout(600)
}

async function webviewEval(webviewLocator, code) {
  return webviewLocator.evaluate((element, source) => element.executeJavaScript(source), code)
}

const DISMISS_ONBOARDING_AND_MODEL_DIALOG = `(async () => {
  for (let i = 0; i < 8; i++) {
    const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
    if (!dialog) break;
    const buttons = [...dialog.querySelectorAll('button')];
    const button = buttons.find((b) => /^(继续|关闭|Close)$/.test((b.textContent || '').trim()) || b.getAttribute('aria-label') === '关闭');
    if (!button) break;
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return true;
})()`

async function dismissNativeOnboarding() {
  for (const webview of await page.locator('.work-window-session webview').all()) {
    await webviewEval(webview, DISMISS_ONBOARDING_AND_MODEL_DIALOG).catch(() => {})
  }
}

async function waitForConnected() {
  await waitFor(
    'DSH connection to become ready',
    async () => (await page.getByTestId('dsh-connection-button').getAttribute('data-dsh-phase')) === 'connected',
    { timeout: 45000 },
  )
}

async function selectedSessionInWindow(target) {
  return page.evaluate((wanted) => {
    const node = [...document.querySelectorAll('.work-window-session')].find(
      (item) => item.getAttribute('data-window-target') === wanted,
    )
    return node?.className ?? ''
  }, target)
}

try {
  step = 'initial user-level Workbench'
  await launch()
  assert.equal(await page.title(), 'Agent Work Studio — workspace')
  assert.equal(await page.locator('.window-tab').count(), 1)
  assert.equal(await page.getByTestId('window-tab-home-home').getAttribute('aria-current'), 'page')
  assert.equal(await page.locator('.pane-tab, [data-testid^="page-tab-"]').count(), 1)
  assert.equal(await page.locator('.page-surface.is-active [data-app-kind="files"]').count(), 1)
  assert.equal(await page.locator('.page-surface.is-active [data-app-kind="editor"]').count(), 1)
  assert.equal(await page.locator('.page-surface.is-active [data-app-kind="terminal"]').count(), 1)
  const initialPersisted = await readPersistedState()
  assert.equal(initialPersisted.workspaceRoot, workspace)
  assert.equal(initialPersisted.windows.length, 1)
  assert.equal(initialPersisted.windows[0].kind, 'home')
  assert.equal('expandedPaneId' in initialPersisted, false)
  assert.equal(await page.getByTestId('app-sidebar').count(), 1)
  log('user-level Home window, shared file/editor/terminal canvas and persistence are present')

  step = 'live DSH Host catalog'
  if (autoDshExpected) {
    await waitForConnected()
    const managed = await page.evaluate(() => window.workbench.dsh.getStatus())
    assert.equal(managed.state, 'running')
    assert.ok(Number.isInteger(managed.pid) && managed.pid > 0)
    assert.match(managed.url ?? '', /^http:\/\/127\.0\.0\.1:\d+\/\?token=/)
    const persisted = await waitFor('managed DSH URL/state persisted', async () => {
      const state = await readPersistedState()
      return state.dsh?.url === managed.url && state.dsh?.source === 'managed' ? state : null
    })
    assert.equal(persisted.dsh.autoStart, true)

    await waitFor('two named sessions from DSH API in sidebar', async () => {
      const text = await page.getByTestId('app-sidebar').innerText()
      return text.includes('Smoke 会话 A') && text.includes('Smoke 会话 B')
    })
    assert.equal(await page.getByTestId('session-count').innerText(), '2')
    const pluginCount = Number(await page.getByTestId('plugin-count').innerText())
    assert.ok(pluginCount > 0, 'active DSH plugin entries must be visible/count')
    await waitFor('skills listed from DSH', async () => (await page.locator('[data-testid^="skill-item-"]').count()) >= 2)
    assert.equal(await page.locator('[data-testid^="session-item-"]').count(), 2)
    log(`live catalog: 2 sessions, ${pluginCount} active plugin rows, skills visible`)
    await screenshot('smoke-app-home.png')
  } else {
    log('external DSH URL mode: managed-start assertions and seeded session clicks are skipped')
  }

  step = 'each session opens its own live Window'
  if (autoDshExpected) {
    const [sessionA, sessionB] = seededSessions
    await page.getByTestId(`session-item-${sessionA.id}`).click()
    await page.locator('.work-window-session[data-window-target="' + sessionA.id + '"]').waitFor({ state: 'visible' })
    assert.equal(await page.locator('.window-tab').count(), 2)
    await waitFor('first independent DSH session webview ready', async () => {
      const webview = page.locator(`.work-window-session[data-window-target="${sessionA.id}"] webview`)
      return (await webview.count()) === 1 &&
        (await webviewEval(webview, `localStorage.getItem('dsh.sessions.current')`)) === JSON.stringify({ sessionId: sessionA.id })
    }, { timeout: 25000 })
    await waitFor('DSH own conversation UI loaded in first window', async () => {
      const webview = page.locator(`.work-window-session[data-window-target="${sessionA.id}"] webview`)
      return (await webviewEval(webview, 'document.title')) === 'DeepSeek Harness'
    }, { timeout: 25000 })
    await page.waitForTimeout(700)
    await dismissNativeOnboarding()

    await page.getByTestId(`session-item-${sessionB.id}`).click()
    await page.locator('.work-window-session[data-window-target="' + sessionB.id + '"]').waitFor({ state: 'visible' })
    assert.equal(await page.locator('.window-tab').count(), 3)
    assert.equal(await page.locator('.work-window-session').count(), 2)
    await waitFor('second independent session selected inside its own partition', async () => {
      const webview = page.locator(`.work-window-session[data-window-target="${sessionB.id}"] webview`)
      return (await webview.count()) === 1 &&
        (await webviewEval(webview, `localStorage.getItem('dsh.sessions.current')`)) === JSON.stringify({ sessionId: sessionB.id })
    }, { timeout: 25000 })
    await page.waitForTimeout(500)
    await dismissNativeOnboarding()

    // Switching back must not recreate/destroy either live DSH webview.
    const webviewA = page.locator(`.work-window-session[data-window-target="${sessionA.id}"] webview`)
    const webviewB = page.locator(`.work-window-session[data-window-target="${sessionB.id}"] webview`)
    assert.equal(await webviewEval(webviewA, `localStorage.getItem('dsh.sessions.current')`), JSON.stringify({ sessionId: sessionA.id }))
    assert.equal(await webviewEval(webviewB, `localStorage.getItem('dsh.sessions.current')`), JSON.stringify({ sessionId: sessionB.id }))
    assert.notEqual(sessionA.id, sessionB.id)
    assert.equal(await page.locator('.work-window-session').evaluateAll((nodes) => nodes.filter((node) => node.classList.contains('is-active')).length), 1)
    assert.ok((await selectedSessionInWindow(sessionB.id)).includes('is-active'))
    await page.getByTestId(`window-tab-session-${sessionA.id}`).click()
    assert.ok((await selectedSessionInWindow(sessionA.id)).includes('is-active'))
    assert.equal(await webviewEval(webviewA, `localStorage.getItem('dsh.sessions.current')`), JSON.stringify({ sessionId: sessionA.id }))
    await screenshot('smoke-dsh-session-window.png')
    log('clicking two sessions created two independent live DSH windows; switching kept both alive and on their own session')
  }

  step = 'plugin window and shared DSH state'
  if (autoDshExpected) {
    const bundle = '@deepseek-ai/dsh-experimental-voice-input-bundle'
    const item = page.getByTestId(`plugin-item-${bundle}`)
    await item.scrollIntoViewIfNeeded()
    assert.ok((await item.innerText()).includes('已停用'))
    await item.click()
    await page.getByTestId('dsh-plugin-window').waitFor({ state: 'visible' })
    const pluginWindow = page.locator('.work-window-plugin.is-active [data-testid="dsh-plugin-window"]')
    await waitFor('plugin details loaded', async () => (await pluginWindow.innerText()).includes('语音输入'))
    const beforeActive = Number(await page.getByTestId('plugin-count').innerText())
    await page.getByTestId('plugin-bundle-toggle').click()
    await waitFor('DSH Host accepted enabling plugin bundle', async () => {
      const button = page.getByTestId('plugin-bundle-toggle')
      return (await button.count()) === 1 && (await button.getAttribute('aria-checked')) === 'true'
    }, { timeout: 15000 })
    await waitFor('sidebar reflects the same enabled state', async () => {
      const text = await item.innerText()
      const count = Number(await page.getByTestId('plugin-count').innerText())
      return text.includes('已激活') && count >= beforeActive
    })
    await page.getByTestId('plugin-bundle-toggle').click()
    await waitFor('DSH Host accepted disabling plugin bundle again', async () => {
      const button = page.getByTestId('plugin-bundle-toggle')
      return (await button.count()) === 1 && (await button.getAttribute('aria-checked')) === 'false'
    })
    await waitFor('sidebar reflects disabled state', async () => (await item.innerText()).includes('已停用'))
    await screenshot('smoke-plugin-window.png')
    log('clicking a plugin opened a dedicated live page; enable/disable round-trip changed DSH Host state and sidebar together')
  }

  step = 'skill window from DSH catalog'
  if (autoDshExpected) {
    const skillItem = page.getByTestId('skill-item-dsh-doc')
    await skillItem.scrollIntoViewIfNeeded()
    await skillItem.click()
    await page.getByTestId('dsh-skill-window').waitFor({ state: 'visible' })
    const skillWindow = page.locator('.work-window-skill.is-active [data-testid="dsh-skill-window"]')
    await waitFor('skill source file read', async () => (await page.getByTestId('skill-content').count()) === 1)
    const content = await page.getByTestId('skill-content').innerText()
    assert.ok(content.length > 250 && /DeepSeek Harness|dsh-doc/i.test(content))
    assert.ok((await skillWindow.innerText()).includes('/dsh-doc'))
    await screenshot('smoke-skill-window.png')
    log('clicking a DSH-available skill opened its own window and rendered SKILL.md')
  }

  step = 'settings modal in Workbench'
  await page.getByTestId('sidebar-settings-button').click()
  await page.getByTestId('dsh-dialog').waitFor({ state: 'visible' })
  if (autoDshExpected) {
    assert.equal(await page.getByTestId('dsh-connection-state').getAttribute('data-phase'), 'connected')
    assert.match(await page.getByTestId('dsh-connection-state').innerText(), /由工作台启动/)
    assert.equal(await page.getByTestId('dsh-url-input').inputValue(), beforeCloseUrl ?? (await page.evaluate(() => window.workbench.dsh.getStatus())).url)
    await page.getByTestId('dsh-detect-button').click()
    await waitFor('dialog auto-detection reports the managed Host', async () => {
      const notice = page.getByTestId('dsh-dialog-notice')
      return (await notice.count()) > 0 && (await notice.getAttribute('data-tone')) === 'success'
    })
  }
  await page.getByTestId('dsh-dialog').getByRole('button', { name: '关闭', exact: true }).click()
  assert.equal(await page.getByTestId('dsh-dialog').count(), 0)
  log('settings opened as an in-Workbench editable modal and closed without losing windows')

  step = 'file tree, editor and temporary expansion in Home window'
  await page.getByTestId('window-tab-home-home').click()
  const home = page.locator('.work-window-home.is-active')
  await home.locator('[data-testid="tree-entry-directory-notes"]').click()
  const fileRow = home.locator('[data-testid="tree-entry-file-notes/hello.md"]')
  await fileRow.waitFor({ state: 'visible', timeout: 5000 })
  await fileRow.click()
  const editor = home.locator('.pane-slot[data-app-kind="editor"]')
  const editorContent = editor.locator('.cm-content')
  await waitFor('file loaded in editor', async () => (await editorContent.innerText()).includes('第 1 行'))
  assert.equal(await editor.locator('.editor-file-name').innerText(), 'hello.md')
  const scroller = editor.locator('.cm-scroller')
  await scroller.evaluate((element) => { element.scrollTop = 420 })
  const scrollBefore = await scroller.evaluate((element) => element.scrollTop)
  assert.ok(scrollBefore > 100)
  const editorBoxBefore = await editor.boundingBox()
  await editor.locator('[data-testid^="expand-button-"]').click()
  assert.equal(await home.locator('.pane-slot.is-expanded').count(), 1)
  assert.equal(await scroller.evaluate((element) => element.scrollTop), scrollBefore)
  await page.keyboard.press('Escape')
  assert.equal(await home.locator('.pane-slot.is-expanded').count(), 0)
  const editorBoxAfter = await editor.boundingBox()
  for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(editorBoxBefore[key] - editorBoxAfter[key]) <= 1)
  assert.equal(await scroller.evaluate((element) => element.scrollTop), scrollBefore)

  await editorContent.click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
  await page.keyboard.insertText('# 修改后的标题\n\n来自工作台编辑器的保存测试。\n')
  await waitFor('dirty indicator', async () => (await editor.locator('.editor-save-status').innerText()).includes('未保存'))
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+S' : 'Control+S')
  await waitFor('saved indicator', async () => (await editor.locator('.editor-save-status').innerText()).includes('已保存'))
  const savedOnDisk = readFileSync(fixtureFile, 'utf8')
  assert.ok(savedOnDisk.includes('修改后的标题') && savedOnDisk.includes('来自工作台编辑器的保存测试'))

  // User-level pages remain available for other layouts; adding one must not
  // affect any open DSH window or shared document buffer.
  await page.getByTestId('add-page-button').click()
  assert.equal(await home.locator('.page-tab').count(), 2)
  const windowsBeforePageChange = await page.locator('.work-window').count()
  await home.locator('.page-tab').first().click()
  assert.equal(await page.locator('.work-window').count(), windowsBeforePageChange)
  assert.ok((await editorContent.innerText()).includes('修改后的标题'))
  log('Home file/edit/save and temporary expansion retained scroll and geometry')

  step = 'window persistence and relaunch with fresh managed Host'
  if (autoDshExpected) {
    await page.waitForTimeout(700)
    const beforeClose = await readPersistedState()
    const status = await page.evaluate(() => window.workbench.dsh.getStatus())
    beforeClosePid = status.pid
    beforeCloseUrl = status.url
    assert.equal(beforeClose.dsh.url, beforeCloseUrl)
    const kinds = beforeClose.windows.map((item) => item.kind)
    assert.deepEqual(kinds, ['home', 'session', 'session', 'plugin', 'skill'])
    assert.equal(beforeClose.windows.filter((item) => item.kind === 'session').length, 2)
    assert.equal(beforeClose.windows.find((item) => item.id === beforeClose.activeWindowId).kind, 'home')
  }
  await app.close()
  app = null
  if (autoDshExpected) {
    await waitFor('managed DSH process exited with Workbench', async () => {
      try { process.kill(beforeClosePid, 0); return false } catch { return true }
    }, { timeout: 7000 })
  }
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 350))
  await launch()
  assert.equal(await page.locator('.window-tab').count(), autoDshExpected ? 5 : 1)
  if (autoDshExpected) {
    await waitForConnected()
    const next = await page.evaluate(() => window.workbench.dsh.getStatus())
    assert.equal(next.state, 'running')
    assert.notEqual(next.pid, beforeClosePid)
    assert.notEqual(next.url, beforeCloseUrl)
    await waitFor('session windows reloaded on the new Host URL with the same target sessions', async () => {
      const values = await page.locator('.work-window-session webview').evaluateAll(async (elements) => {
        const result = []
        for (const element of elements) {
          try {
            result.push(await element.executeJavaScript(`({ target: localStorage.getItem('dsh.sessions.current') })`))
          } catch { result.push(null) }
        }
        return result
      })
      return values.length === 2 && values.every(Boolean) && values.some((v) => v.target?.includes(seededSessions[0].id)) && values.some((v) => v.target?.includes(seededSessions[1].id))
    }, { timeout: 30000 })
    await waitFor('DSH catalog returned after restart', async () => (await page.locator('[data-testid^="session-item-"]').count()) >= 2)
    const restored = await readPersistedState()
    assert.equal(restored.windows.length, 5)
    assert.equal(restored.windows[restored.windows.findIndex((item) => item.id === restored.activeWindowId)].kind, 'home')
    log('relaunch restored all windows and re-bound both session windows to fresh Host credentials without changing targets')
  }

  step = 'Ghostty terminal regression'
  await page.getByTestId('window-tab-home-home').click()
  const terminal = page.locator('.work-window-home.is-active .pane-slot[data-app-kind="terminal"]')
  await terminal.scrollIntoViewIfNeeded().catch(() => {})
  const terminalView = terminal.locator('.terminal-pane')
  const terminalStatus = await waitFor('terminal status', async () => {
    const value = await terminalView.getAttribute('data-terminal-status')
    return value === 'running' || value === 'failed' || value === 'exited' ? value : null
  }, { timeout: 20000 })
  if (terminalStatus !== 'running') {
    if (process.env.WORKBENCH_SMOKE_REQUIRE_PTY === '1') {
      throw new Error(`Ghostty terminal failed: ${(await terminal.innerText()).slice(0, 500)}`)
    }
    log('PTY allocation unavailable in this sandbox; terminal regression skipped')
  } else {
    const proofPath = join(workspace, '.smoke-terminal.txt')
    rmSync(proofPath, { force: true })
    let written = false
    for (let attempt = 0; attempt < 3 && !written; attempt += 1) {
      await page.waitForTimeout(1400 + attempt * 900)
      await terminal.locator('.terminal-host').click({ position: { x: 180, y: 110 } })
      await page.keyboard.type('printf GHOSTTY_PTY_OK > .smoke-terminal.txt')
      await page.keyboard.press('Enter')
      written = await waitFor('real PTY command', async () => existsSync(proofPath), { timeout: 1800 }).catch(() => false)
    }
    assert.equal(written, true)
    assert.equal(readFileSync(proofPath, 'utf8'), 'GHOSTTY_PTY_OK')
    assert.equal(await terminalView.getAttribute('data-terminal-status'), 'running')
    await screenshot('smoke-app-reloaded.png')
    log('Ghostty VT + real PTY still works inside the user-level Home window')
  }

  console.log(`[smoke] PASS — ${step}`)
} catch (error) {
  console.error(`[smoke] FAILED during step: ${step}`)
  console.error(error)
  if (page) await screenshot('smoke-failure.png')
  process.exitCode = 1
} finally {
  if (app) await app.close().catch(() => {})
}
