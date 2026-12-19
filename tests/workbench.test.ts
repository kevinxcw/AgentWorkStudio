import { describe, expect, it } from 'vitest'
import {
  createInitialState,
  fromPersistedState,
  isDocumentDirty,
  isValidPersistedState,
  migratePersistedState,
  toPersistedState,
  workbenchReducer,
} from '../src/client/ui/state/workbench'
import { collectPaneIds } from '../src/client/ui/state/layout'

function homePage(state: ReturnType<typeof createInitialState>) {
  return state.pages.find((page) => page.name === '主页') ?? state.pages[0]
}

function findPane(state: ReturnType<typeof createInitialState>, kind: string): string {
  const paneId = Object.keys(state.panes).find((id) => state.apps[state.panes[id].appId]?.kind === kind)
  if (!paneId) throw new Error(`missing ${kind} pane`)
  return paneId
}

describe('user-level Workbench canvas', () => {
  it('starts at the supplied root with one page and file/editor/terminal panes', () => {
    const state = createInitialState('/Users/example')
    expect(state.workspaceRoot).toBe('/Users/example')
    expect(state.pages.map((page) => page.name)).toEqual(['主页'])
    expect(state.expandedPaneId).toBeNull()
    expect(state.schemaVersion).toBe(2)
    expect(state.modeEnabled).toBe(false)
    expect(Object.values(state.apps).map((app) => app.kind).sort()).toEqual(['editor', 'files', 'terminal'])
    for (const paneId of collectPaneIds(homePage(state).layout)) {
      expect(state.panes[paneId]).toBeDefined()
      expect(state.apps[state.panes[paneId].appId]).toBeDefined()
    }
    expect('dsh' in state).toBe(false)
    expect('windows' in state).toBe(false)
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
    expect(workbenchReducer(state, { type: 'collapseExpanded' }).expandedPaneId).toBeNull()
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

  it('closes non-final panes and refuses to remove the final pane', () => {
    let state = createInitialState('/tmp/home')
    const editor = findPane(state, 'editor')
    const appId = state.panes[editor].appId
    state = workbenchReducer(state, { type: 'openFile', paneId: editor, path: 'one.md' })
    state = workbenchReducer(state, { type: 'closePane', paneId: editor })
    expect(state.panes[editor]).toBeUndefined()
    expect(state.apps[appId]).toBeUndefined()
    expect(state.documents['one.md']).toBeUndefined()
    state = workbenchReducer(state, { type: 'addPage' })
    const only = collectPaneIds(state.pages[state.pages.length - 1].layout)[0]
    expect(workbenchReducer(state, { type: 'closePane', paneId: only })).toBe(state)
  })
})

describe('shared document buffers', () => {
  it('tracks edits and keeps content chosen at save time', () => {
    let state = createInitialState('/tmp/home')
    const pane = findPane(state, 'editor')
    state = workbenchReducer(state, { type: 'openFile', paneId: pane, path: 'docs/note.md' })
    state = workbenchReducer(state, { type: 'docLoaded', path: 'docs/note.md', content: 'one' })
    expect(isDocumentDirty(state.documents['docs/note.md'])).toBe(false)
    state = workbenchReducer(state, { type: 'docChange', path: 'docs/note.md', content: 'two' })
    expect(isDocumentDirty(state.documents['docs/note.md'])).toBe(true)
    state = workbenchReducer(state, { type: 'docChange', path: 'docs/note.md', content: 'three' })
    state = workbenchReducer(state, { type: 'docSaved', path: 'docs/note.md', savedContent: 'two', savedAt: 1 })
    expect(state.documents['docs/note.md'].content).toBe('three')
    expect(isDocumentDirty(state.documents['docs/note.md'])).toBe(true)
  })

  it('opens files in an existing editor or splits a new editor when none exists', () => {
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

  it('shares one buffer across editor panes and only refreshes clean buffers', () => {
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
    expect(workbenchReducer(state, { type: 'docRefresh', path: 'shared.md', content: 'external' })).toBe(state)
  })

  it('retries a failed load', () => {
    let state = createInitialState('/tmp/home')
    const pane = findPane(state, 'editor')
    state = workbenchReducer(state, { type: 'openFile', paneId: pane, path: 'x.bin' })
    state = workbenchReducer(state, { type: 'docLoadError', path: 'x.bin', error: 'binary' })
    expect(state.documents['x.bin'].status).toBe('error')
    state = workbenchReducer(state, { type: 'docRetry', path: 'x.bin' })
    expect(state.documents['x.bin'].status).toBe('loading')
    expect(state.documents['x.bin'].error).toBeUndefined()
  })

  it('manages pages and protects the final page', () => {
    let state = createInitialState('/tmp/home')
    state = workbenchReducer(state, { type: 'addPage' })
    const added = state.pages[state.pages.length - 1]
    expect(added.name).toBe('窗口 2')
    state = workbenchReducer(state, { type: 'renamePage', pageId: added.id, name: '  新页面  ' })
    expect(state.pages.find((page) => page.id === added.id)?.name).toBe('新页面')
    state = workbenchReducer(state, { type: 'deletePage', pageId: added.id })
    expect(state.pages.some((page) => page.id === added.id)).toBe(false)
    expect(workbenchReducer(state, { type: 'deletePage', pageId: state.pages[0].id })).toBe(state)
  })

  it('opens each real Session in its own window and focuses a repeated Session', () => {
    let state = createInitialState('/tmp/home')
    state = workbenchReducer(state, {
      type: 'openSessionWindow',
      sessionId: 'session-a',
      title: 'Session A',
    })
    const pageCount = state.pages.length
    const added = state.pages[state.pages.length - 1]
    expect(added.name).toBe('Session A')
    expect(added.layout).toEqual({ type: 'pane', paneId: expect.any(String) })
    const paneId = added.layout.type === 'pane' ? added.layout.paneId : ''
    const app = state.apps[state.panes[paneId].appId]
    expect(app).toMatchObject({ kind: 'session', sessionId: 'session-a' })

    state = workbenchReducer(state, { type: 'openNativeWindow', panelId: 'plugins', title: '插件' })
    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'session-b', title: 'Session B' })
    expect(state.pages).toHaveLength(pageCount + 2)

    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'session-a', title: 'Ignored title' })
    expect(state.pages).toHaveLength(pageCount + 2)
    expect(state.activePageId).toBe(added.id)

    state = workbenchReducer(state, { type: 'openNativeWindow', panelId: 'plugins', title: '插件' })
    expect(state.pages).toHaveLength(pageCount + 2)
  })

  it('persists the global mode without discarding the open windows', () => {
    let state = workbenchReducer(createInitialState('/tmp/home'), { type: 'setModeEnabled', enabled: true })
    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'session-a', title: 'Session A' })
    const snapshot = toPersistedState(state)
    expect(snapshot.modeEnabled).toBe(true)
    expect(fromPersistedState(snapshot).modeEnabled).toBe(true)
    expect(fromPersistedState(snapshot).pages).toEqual(state.pages)
  })
})

describe('persistence contract', () => {
  it('round-trips only durable canvas fields and drops temporary expansion', () => {
    let state = createInitialState('/tmp/home')
    state = workbenchReducer(state, { type: 'toggleExpand', paneId: findPane(state, 'editor') })
    const snapshot = toPersistedState(state)
    expect('expandedPaneId' in snapshot).toBe(false)
    expect(isValidPersistedState(snapshot)).toBe(true)
    const restored = fromPersistedState(snapshot)
    expect(restored.expandedPaneId).toBeNull()
    expect(restored.pages).toEqual(state.pages)
    expect(restored.documents).toEqual(state.documents)
  })

  it('rejects malformed canvas state and ignores unknown extra fields', () => {
    const state = createInitialState('/tmp/home')
    expect(isValidPersistedState(toPersistedState(state))).toBe(true)
    expect(isValidPersistedState({ ...state, schemaVersion: 99 })).toBe(false)
    expect(isValidPersistedState({ ...state, pages: [] })).toBe(false)
    expect(isValidPersistedState({ ...state, activePageId: 'missing' })).toBe(false)
    expect(isValidPersistedState({ ...state, documents: null })).toBe(false)
    expect(isValidPersistedState({ ...state, dsh: { url: null }, windows: [], activeWindowId: 'home' })).toBe(true)
  })

  it('migrates a valid 0.2.0 state as a mode-off schema 2 state', () => {
    const current = toPersistedState(createInitialState('/tmp/home'))
    const legacy: Record<string, unknown> = { ...current, schemaVersion: 1 }
    delete legacy.modeEnabled
    const migrated = migratePersistedState(legacy)
    expect(migrated).toMatchObject({ schemaVersion: 2, modeEnabled: false })
    expect(migrated?.pages).toEqual(current.pages)
    expect(migratePersistedState({ ...legacy, workspaceRoot: 42 })).toBeNull()
    expect(migratePersistedState({ ...legacy, apps: { broken: { kind: 'session' } } })).toBeNull()
  })
})
