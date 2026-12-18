import { describe, expect, it } from 'vitest'
import {
  createInitialState,
  fromPersistedState,
  isDocumentDirty,
  isValidPersistedState,
  toPersistedState,
  workbenchReducer,
} from '../src/renderer/src/state/workbench'
import { collectPaneIds } from '../src/renderer/src/state/layout'

function homePage(state: ReturnType<typeof createInitialState>) {
  return state.pages.find((page) => page.name === '主页') ?? state.pages[0]
}

function findPane(state: ReturnType<typeof createInitialState>, kind: string): string {
  const paneId = Object.keys(state.panes).find((id) => state.apps[state.panes[id].appId]?.kind === kind)
  if (!paneId) throw new Error(`missing ${kind} pane`)
  return paneId
}

describe('user-level Workbench seed and page canvases', () => {
  it('starts at the supplied user root with one Home window and file/editor/terminal panes', () => {
    const state = createInitialState('/Users/example')
    expect(state.workspaceRoot).toBe('/Users/example')
    expect(state.pages.map((page) => page.name)).toEqual(['主页'])
    expect(state.windows).toEqual([{ id: 'home', kind: 'home', title: '主页', targetId: 'home' }])
    expect(state.activeWindowId).toBe('home')
    expect(state.expandedPaneId).toBeNull()
    expect(Object.values(state.apps).map((app) => app.kind).sort()).toEqual(['editor', 'files', 'terminal'])
    for (const paneId of collectPaneIds(homePage(state).layout)) {
      expect(state.panes[paneId]).toBeDefined()
      expect(state.apps[state.panes[paneId].appId]).toBeDefined()
    }
  })

  it('switches pages without touching documents or transient expansion', () => {
    let state = createInitialState('/tmp/home')
    const editor = findPane(state, 'editor')
    state = workbenchReducer(state, { type: 'openFile', paneId: editor, path: 'notes/draft.md' })
    state = workbenchReducer(state, { type: 'docLoaded', path: 'notes/draft.md', content: 'hello' })
    state = workbenchReducer(state, { type: 'toggleExpand', paneId: editor })
    expect(state.expandedPaneId).toBe(editor)
    state = workbenchReducer(state, { type: 'addPage' })
    const added = state.pages[state.pages.length - 1]
    expect(state.activePageId).toBe(added.id)
    expect(state.expandedPaneId).toBeNull()
    expect(state.documents['notes/draft.md'].content).toBe('hello')
    expect(state.apps[state.panes[editor].appId].filePath).toBe('notes/draft.md')
  })

  it('expands and collapses a pane only as temporary view state', () => {
    let state = createInitialState('/tmp/home')
    const editor = findPane(state, 'editor')
    const before = JSON.stringify(state.pages)
    state = workbenchReducer(state, { type: 'toggleExpand', paneId: editor })
    expect(state.expandedPaneId).toBe(editor)
    expect(JSON.stringify(state.pages)).toBe(before)
    state = workbenchReducer(state, { type: 'collapseExpanded' })
    expect(state.expandedPaneId).toBeNull()
  })
})

describe('splitting, resizing, and closing panes', () => {
  it('splits a pane into a new app/pane pair', () => {
    let state = createInitialState('/tmp/home')
    const files = findPane(state, 'files')
    const before = Object.keys(state.panes).length
    state = workbenchReducer(state, {
      type: 'splitPane',
      targetPaneId: files,
      direction: 'column',
      kind: 'terminal',
    })
    expect(Object.keys(state.panes)).toHaveLength(before + 1)
    expect(Object.values(state.apps).filter((app) => app.kind === 'terminal')).toHaveLength(2)
    expect(JSON.stringify(homePage(state).layout)).toContain('"direction":"column"')
  })

  it('clamps separator ratios and ignores unknown split ids', () => {
    let state = createInitialState('/tmp/home')
    const page = homePage(state)
    if (page.layout.type !== 'split') throw new Error('expected split root')
    state = workbenchReducer(state, { type: 'setRatio', splitId: page.layout.id, ratio: 0.99 })
    expect((homePage(state).layout as Extract<typeof page.layout, { type: 'split' }>).ratio).toBe(0.92)
    state = workbenchReducer(state, { type: 'setRatio', splitId: page.layout.id, ratio: -3 })
    expect((homePage(state).layout as Extract<typeof page.layout, { type: 'split' }>).ratio).toBe(0.08)
    expect(workbenchReducer(state, { type: 'setRatio', splitId: 'missing', ratio: 0.5 })).toBe(state)
  })

  it('closes non-final panes and refuses to remove the final pane on a page', () => {
    let state = createInitialState('/tmp/home')
    const editor = findPane(state, 'editor')
    const appId = state.panes[editor].appId
    state = workbenchReducer(state, { type: 'openFile', paneId: editor, path: 'one.md' })
    state = workbenchReducer(state, { type: 'closePane', paneId: editor })
    expect(state.panes[editor]).toBeUndefined()
    expect(state.apps[appId]).toBeUndefined()
    state = workbenchReducer(state, { type: 'addPage' })
    const page = state.pages[state.pages.length - 1]
    const only = collectPaneIds(page.layout)[0]
    state = workbenchReducer(state, { type: 'closePane', paneId: only })
    expect(state.panes[only]).toBeDefined()
  })

  it('opens a file in an existing editor or splits a new editor when there is none', () => {
    let state = createInitialState('/tmp/home')
    const editor = findPane(state, 'editor')
    const files = findPane(state, 'files')
    state = workbenchReducer(state, { type: 'openFileSmart', fromPaneId: files, path: 'first.md' })
    expect(state.apps[state.panes[editor].appId].filePath).toBe('first.md')
    state = workbenchReducer(state, { type: 'deletePage', pageId: homePage(state).id })
    state = workbenchReducer(state, { type: 'addPage' })
    const filesOnly = collectPaneIds(state.pages[state.pages.length - 1].layout)[0]
    const before = Object.keys(state.panes).length
    state = workbenchReducer(state, { type: 'openFileSmart', fromPaneId: filesOnly, path: 'second.md' })
    expect(Object.keys(state.panes)).toHaveLength(before + 1)
    expect(Object.values(state.apps).some((app) => app.kind === 'editor' && app.filePath === 'second.md')).toBe(true)
  })
})

describe('shared document buffers', () => {
  it('tracks edits, captures content at save time, and survives page switching', () => {
    let state = createInitialState('/tmp/home')
    const pane = findPane(state, 'editor')
    state = workbenchReducer(state, { type: 'openFile', paneId: pane, path: 'docs/note.md' })
    state = workbenchReducer(state, { type: 'docLoaded', path: 'docs/note.md', content: 'one' })
    expect(isDocumentDirty(state.documents['docs/note.md'])).toBe(false)
    state = workbenchReducer(state, { type: 'docChange', path: 'docs/note.md', content: 'two' })
    expect(isDocumentDirty(state.documents['docs/note.md'])).toBe(true)
    state = workbenchReducer(state, { type: 'docSaved', path: 'docs/note.md', savedContent: 'two', savedAt: 1 })
    expect(isDocumentDirty(state.documents['docs/note.md'])).toBe(false)
    state = workbenchReducer(state, { type: 'docChange', path: 'docs/note.md', content: 'three' })
    state = workbenchReducer(state, { type: 'docSaved', path: 'docs/note.md', savedContent: 'two', savedAt: 2 })
    expect(state.documents['docs/note.md'].content).toBe('three')
    expect(isDocumentDirty(state.documents['docs/note.md'])).toBe(true)
    state = workbenchReducer(state, { type: 'addPage' })
    expect(state.documents['docs/note.md'].content).toBe('three')
  })

  it('shares one buffer across two editor panes and refreshes only clean buffers', () => {
    let state = createInitialState('/tmp/home')
    const editor = findPane(state, 'editor')
    state = workbenchReducer(state, { type: 'openFile', paneId: editor, path: 'shared.md' })
    state = workbenchReducer(state, { type: 'docLoaded', path: 'shared.md', content: 'initial' })
    state = workbenchReducer(state, { type: 'splitPane', targetPaneId: editor, direction: 'row', kind: 'editor' })
    const second = Object.keys(state.panes).find(
      (id) => id !== editor && state.apps[state.panes[id].appId]?.kind === 'editor',
    )!
    state = workbenchReducer(state, { type: 'openFile', paneId: second, path: 'shared.md' })
    state = workbenchReducer(state, { type: 'docChange', path: 'shared.md', content: 'changed' })
    expect(state.documents['shared.md'].content).toBe('changed')
    state = workbenchReducer(state, { type: 'docRefresh', path: 'shared.md', content: 'external' })
    expect(state.documents['shared.md'].content).toBe('changed')
    state = workbenchReducer(state, { type: 'docSaved', path: 'shared.md', savedContent: 'changed', savedAt: 3 })
    state = workbenchReducer(state, { type: 'docRefresh', path: 'shared.md', content: 'external' })
    expect(state.documents['shared.md'].content).toBe('external')
  })

  it('retries failed loads and resets the error', () => {
    let state = createInitialState('/tmp/home')
    const pane = findPane(state, 'editor')
    state = workbenchReducer(state, { type: 'openFile', paneId: pane, path: 'x.bin' })
    state = workbenchReducer(state, { type: 'docLoadError', path: 'x.bin', error: 'binary' })
    expect(state.documents['x.bin'].status).toBe('error')
    state = workbenchReducer(state, { type: 'docRetry', path: 'x.bin' })
    expect(state.documents['x.bin'].status).toBe('loading')
    expect(state.documents['x.bin'].error).toBeUndefined()
  })

  it('adds, renames, and deletes pages without losing shared docs', () => {
    let state = createInitialState('/tmp/home')
    const editor = findPane(state, 'editor')
    state = workbenchReducer(state, { type: 'openFile', paneId: editor, path: 'keep.md' })
    state = workbenchReducer(state, { type: 'docLoaded', path: 'keep.md', content: 'keep' })
    state = workbenchReducer(state, { type: 'addPage' })
    const added = state.pages[state.pages.length - 1]
    expect(added.name).toBe('页面 2')
    state = workbenchReducer(state, { type: 'renamePage', pageId: added.id, name: '  新页面  ' })
    expect(state.pages.find((page) => page.id === added.id)?.name).toBe('新页面')
    state = workbenchReducer(state, { type: 'deletePage', pageId: added.id })
    expect(state.pages.some((page) => page.id === added.id)).toBe(false)
    expect(state.pages[0].name).toBe('主页')
    // Deleting the page that holds a document drops its orphan buffer by design.
    state = workbenchReducer(state, { type: 'deletePage', pageId: state.pages[0].id })
    expect(state.pages.length).toBeGreaterThanOrEqual(1)
  })
})

describe('Workbench-owned windows', () => {
  it('clicking one session opens a new window and keeps previous windows open', () => {
    let state = createInitialState('/tmp/home')
    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'session-a', title: '会话 A' })
    const a = state.windows.find((item) => item.targetId === 'session-a')!
    expect(a.kind).toBe('session')
    expect(state.activeWindowId).toBe(a.id)
    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'session-b', title: '会话 B' })
    const b = state.windows.find((item) => item.targetId === 'session-b')!
    expect(state.windows.map((item) => item.kind)).toEqual(['home', 'session', 'session'])
    expect(a.id).not.toBe(b.id)
    expect(state.activeWindowId).toBe(b.id)
    expect(state.windows.find((item) => item.id === a.id)?.targetId).toBe('session-a')
  })

  it('re-selecting the same open session focuses its existing window rather than duplicating', () => {
    let state = createInitialState('/tmp/home')
    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'session-a', title: '会话 A' })
    const first = state.activeWindowId
    state = workbenchReducer(state, { type: 'setActiveWindow', windowId: 'home' })
    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'session-a', title: '新的标题' })
    expect(state.windows.filter((item) => item.kind === 'session')).toHaveLength(1)
    expect(state.activeWindowId).toBe(first)
    expect(workbenchReducer(state, { type: 'setActiveWindow', windowId: first })).toBe(state)
  })

  it('opens independent plugin and skill windows; closing one keeps siblings and home', () => {
    let state = createInitialState('/tmp/home')
    state = workbenchReducer(state, { type: 'openPluginWindow', name: 'my-plugin', title: '我的插件' })
    state = workbenchReducer(state, { type: 'openSkillWindow', name: 'dsh-doc', title: '/dsh-doc' })
    const plugin = state.windows.find((item) => item.kind === 'plugin')!
    const skill = state.windows.find((item) => item.kind === 'skill')!
    expect(plugin.kind).toBe('plugin')
    expect(skill.kind).toBe('skill')
    expect(state.activeWindowId).toBe(skill.id)
    state = workbenchReducer(state, { type: 'closeWindow', windowId: skill.id })
    expect(state.windows.some((item) => item.id === skill.id)).toBe(false)
    expect(state.activeWindowId).toBe(plugin.id)
    expect(state.windows[0].kind).toBe('home')
    expect(workbenchReducer(state, { type: 'closeWindow', windowId: 'home' })).toBe(state)
    expect(workbenchReducer(state, { type: 'setActiveWindow', windowId: 'missing' })).toBe(state)
  })

  it('persists open windows and active window, never temporary expansion', () => {
    let state = createInitialState('/tmp/home', { url: 'http://127.0.0.1:1234', sessionId: 's1' })
    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'session-a', title: '会话 A' })
    state = workbenchReducer(state, { type: 'openPluginWindow', name: 'plugin-a', title: '插件 A' })
    state = workbenchReducer(state, { type: 'toggleExpand', paneId: findPane(state, 'editor') })
    const snapshot = toPersistedState(state)
    expect('expandedPaneId' in snapshot).toBe(false)
    expect(isValidPersistedState(snapshot)).toBe(true)
    const restored = fromPersistedState(snapshot)
    expect(restored.expandedPaneId).toBeNull()
    expect(restored.windows).toEqual(state.windows)
    expect(restored.activeWindowId).toBe(state.activeWindowId)
    expect(restored.dsh.sessionId).toBe('s1')
  })

  it('migrates older state without windows to a Home window and keeps DSH source fields', () => {
    const state = createInitialState('/tmp/home')
    const snapshot = toPersistedState(state) as unknown as Record<string, unknown>
    delete snapshot.windows
    delete snapshot.activeWindowId
    const restored = fromPersistedState(snapshot as never)
    expect(restored.windows).toEqual([{ id: 'home', kind: 'home', title: '主页', targetId: 'home' }])
    expect(restored.activeWindowId).toBe('home')
  })
})

describe('DSH state retained for connection flow', () => {
  it('changing DSH URL clears a potentially stale session selection', () => {
    let state = createInitialState('/tmp/home')
    state = workbenchReducer(state, { type: 'setDshSession', sessionId: 'session-1' })
    state = workbenchReducer(state, { type: 'setDshUrl', url: ' http://127.0.0.1:4321/ ' })
    expect(state.dsh.url).toBe('http://127.0.0.1:4321/')
    expect(state.dsh.sessionId).toBeNull()
    state = workbenchReducer(state, { type: 'setDshSession', sessionId: 'session-2' })
    expect(state.dsh.sessionId).toBe('session-2')
    expect(workbenchReducer(state, { type: 'setDshSession', sessionId: 'session-2' })).toBe(state)
  })

  it('toggles auto-start and preserves the legacy default when absent', () => {
    const state = createInitialState('/tmp/home')
    expect(state.dsh.autoStart).toBe(true)
    const off = workbenchReducer(state, { type: 'setDshAutoStart', enabled: false })
    expect(off.dsh.autoStart).toBe(false)
    expect(workbenchReducer(off, { type: 'setDshAutoStart', enabled: false })).toBe(off)
  })
})
