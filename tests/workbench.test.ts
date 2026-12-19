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
import { collectPaneIds, collectPaneRects, type LayoutRect } from '../src/client/ui/state/layout'
import type { SnapZone } from '../src/shared/types'

function homePage(state: ReturnType<typeof createInitialState>) {
  return state.pages.find((page) => page.name === '主页') ?? state.pages[0]
}

function findPane(state: ReturnType<typeof createInitialState>, kind: string): string {
  const paneId = Object.keys(state.panes).find((id) => state.apps[state.panes[id].appId]?.kind === kind)
  if (!paneId) throw new Error(`missing ${kind} pane`)
  return paneId
}

function paneOfKind(
  state: ReturnType<typeof createInitialState>,
  page: ReturnType<typeof createInitialState>['pages'][number],
  kind: string,
): string {
  const paneId = collectPaneIds(page.layout).find((id) => state.apps[state.panes[id].appId]?.kind === kind)
  if (!paneId) throw new Error(`missing ${kind} pane in ${page.name}`)
  return paneId
}

function rectOf(state: ReturnType<typeof createInitialState>, paneId: string): LayoutRect {
  const rect = collectPaneRects(homePage(state).layout).find((entry) => entry.paneId === paneId)?.rect
  if (!rect) throw new Error(`missing rect for ${paneId}`)
  return rect
}

describe('user-level Workbench canvas', () => {
  it('starts at the supplied root with one page and file/editor/terminal panes', () => {
    const state = createInitialState('/Users/example')
    expect(state.workspaceRoot).toBe('/Users/example')
    expect(state.pages.map((page) => page.name)).toEqual(['主页'])
    expect(state.expandedPaneId).toBeNull()
    expect(state.schemaVersion).toBe(3)
    expect(state.modeEnabled).toBe(false)
    expect(Object.values(state.apps).map((app) => app.kind).sort()).toEqual(['editor', 'files', 'terminal'])
    for (const paneId of collectPaneIds(homePage(state).layout)) {
      expect(state.panes[paneId]).toBeDefined()
      expect(state.apps[state.panes[paneId].appId]).toBeDefined()
    }
    expect('dsh' in state).toBe(false)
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
    const layout = homePage(state).layout
    if (!layout || layout.type !== 'split') throw new Error('expected split root')
    const splitId = layout.id
    state = workbenchReducer(state, { type: 'setRatio', splitId, ratio: 0.99 })
    const updated = homePage(state).layout
    if (!updated || updated.type !== 'split') throw new Error('expected split root')
    expect(updated.ratio).toBe(0.92)
    state = workbenchReducer(state, { type: 'setRatio', splitId, ratio: -3 })
    const clamped = homePage(state).layout
    if (!clamped || clamped.type !== 'split') throw new Error('expected split root')
    expect(clamped.ratio).toBe(0.08)
    expect(workbenchReducer(state, { type: 'setRatio', splitId: 'missing', ratio: 0.5 })).toBe(state)
  })

  it('closes non-final windows and lets the final window leave a reusable empty workspace', () => {
    let state = createInitialState('/tmp/home')
    const editor = findPane(state, 'editor')
    const appId = state.panes[editor].appId
    state = workbenchReducer(state, { type: 'openFile', paneId: editor, path: 'one.md' })
    state = workbenchReducer(state, { type: 'closePane', paneId: editor })
    expect(state.panes[editor]).toBeUndefined()
    expect(state.apps[appId]).toBeUndefined()
    expect(state.documents['one.md']).toBeUndefined()

    state = workbenchReducer(state, { type: 'addPage' })
    const blank = state.pages[state.pages.length - 1]
    expect(blank.layout).toBeNull()
    state = workbenchReducer(state, { type: 'addLocalWindow', pageId: blank.id, kind: 'files' })
    const filled = state.pages[state.pages.length - 1]
    const only = collectPaneIds(filled.layout)[0]
    state = workbenchReducer(state, { type: 'closePane', paneId: only })
    expect(state.pages).toHaveLength(2)
    expect(state.pages[state.pages.length - 1].layout).toBeNull()
    expect(state.activePageId).toBe(blank.id)
    expect(state.panes[only]).toBeUndefined()

    const leafCount = Object.keys(state.panes).length
    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'session-after-close', title: '新会话' })
    expect(state.pages).toHaveLength(2)
    expect(collectPaneIds(state.pages[state.pages.length - 1].layout)).toHaveLength(1)
    expect(Object.keys(state.panes)).toHaveLength(leafCount + 1)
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

    state = workbenchReducer(state, { type: 'addPage' })
    const added = state.pages[state.pages.length - 1]
    state = workbenchReducer(state, { type: 'addLocalWindow', pageId: added.id, kind: 'files' })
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
})

describe('workspaces and automatic placement', () => {
  it('creates an explicitly requested blank workspace and fills it with the next click', () => {
    let state = createInitialState('/tmp/home')
    const home = homePage(state)
    state = workbenchReducer(state, { type: 'addPage' })
    expect(state.pages).toHaveLength(2)
    expect(state.pages[0].layout).toEqual(home.layout)
    const blank = state.pages[1]
    expect(blank.layout).toBeNull()
    expect(blank.name).toBe('工作区 2')
    expect(state.activePageId).toBe(blank.id)

    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'session-a', title: 'Session A' })
    expect(state.pages).toHaveLength(2)
    expect(state.activePageId).toBe(blank.id)
    expect(state.pages[1].layout).toMatchObject({ type: 'pane' })
    expect(state.pages[0].layout).toEqual(home.layout)
    const sessionLeaf = collectPaneIds(state.pages[1].layout)[0]
    expect(state.apps[state.panes[sessionLeaf].appId]).toMatchObject({ kind: 'session', sessionId: 'session-a' })

    state = workbenchReducer(state, { type: 'openNativeWindow', panelId: 'plugins', title: '插件' })
    expect(state.pages).toHaveLength(2)
    expect(collectPaneIds(state.pages[1].layout)).toHaveLength(2)
    expect(state.pages[0].layout).toEqual(home.layout)
  })

  it('places a new Session into a chosen split of the existing workspace, never a new workspace', () => {
    let state = createInitialState('/tmp/home')
    const homeId = homePage(state).id
    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'session-a', title: 'Session A' })
    expect(state.pages).toHaveLength(1)
    expect(state.pages[0].id).toBe(homeId)
    const added = Object.values(state.apps).find((app) => app.kind === 'session')!
    const paneId = collectPaneIds(state.pages[0].layout).find((id) => state.panes[id].appId === added.id)!
    // The best-scoring candidate is the largest tall leaf (the editor): a
    // bottom half gives the Session a near-square 47% × 50% region.
    const rect = rectOf(state, paneId)
    expect(rect.x).toBeCloseTo(0.19, 6)
    expect(rect.y).toBeCloseTo(0.5, 6)
    expect(rect.width).toBeCloseTo(0.81 * 0.58, 6)
    expect(rect.height).toBeCloseTo(0.5, 6)

    const leavesBefore = collectPaneIds(state.pages[0].layout).length
    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'session-b', title: 'Session B' })
    expect(state.pages).toHaveLength(1)
    expect(collectPaneIds(state.pages[0].layout)).toHaveLength(leavesBefore + 1)
  })

  it('keeps placing into a crowded workspace instead of silently creating another', () => {
    let state = createInitialState('/tmp/home')
    const home = homePage(state)
    state = workbenchReducer(state, { type: 'addLocalWindow', pageId: home.id, kind: 'files' })
    state = workbenchReducer(state, { type: 'addLocalWindow', pageId: home.id, kind: 'editor' })
    state = workbenchReducer(state, { type: 'addLocalWindow', pageId: home.id, kind: 'terminal' })
    const leavesBefore = collectPaneIds(state.pages[0].layout).length
    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'crowded', title: '拥挤会话' })
    expect(state.pages).toHaveLength(1)
    expect(collectPaneIds(state.pages[0].layout)).toHaveLength(leavesBefore + 1)
    const ids = collectPaneIds(state.pages[0].layout)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('opens native main pages in the current workspace and focuses repeats without duplicates', () => {
    let state = createInitialState('/tmp/home')
    const homeId = homePage(state).id
    state = workbenchReducer(state, { type: 'openNativeWindow', panelId: 'plugins', title: '插件' })
    expect(state.pages).toHaveLength(1)
    const nativePane = paneOfKind(state, state.pages[0], 'dsh-page')
    const nativeCount = Object.values(state.apps).filter((app) => app.kind === 'dsh-page').length
    state = workbenchReducer(state, { type: 'openNativeWindow', panelId: 'plugins', title: '插件 2' })
    expect(state.pages).toHaveLength(1)
    expect(Object.values(state.apps).filter((app) => app.kind === 'dsh-page')).toHaveLength(nativeCount)
    expect(state.activePageId).toBe(homeId)

    state = workbenchReducer(state, { type: 'addPage' })
    const blankId = state.activePageId
    state = workbenchReducer(state, { type: 'openNativeWindow', panelId: 'plugins', title: '插件' })
    expect(state.pages).toHaveLength(2)
    expect(state.activePageId).toBe(homeId)
    expect(paneOfKind(state, state.pages[0], 'dsh-page')).toBe(nativePane)
    expect(state.pages[1].layout).toBeNull()
    expect(blankId).not.toBe(homeId)
  })

  it('focuses an already-open Session in another workspace instead of adding a second window', () => {
    let state = createInitialState('/tmp/home')
    const homeId = homePage(state).id
    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'session-a', title: 'Session A' })
    state = workbenchReducer(state, { type: 'addPage' })
    const secondId = state.pages[1].id
    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'session-b', title: 'Session B' })
    const pageCount = state.pages.length
    const leafCount = Object.keys(state.panes).length
    state = workbenchReducer(state, { type: 'setActivePage', pageId: homeId })
    state = workbenchReducer(state, { type: 'openSessionWindow', sessionId: 'session-b', title: 'Session B' })
    expect(state.activePageId).toBe(secondId)
    expect(state.pages).toHaveLength(pageCount)
    expect(Object.keys(state.panes)).toHaveLength(leafCount)
    expect(Object.values(state.apps).filter((app) => app.kind === 'session')).toHaveLength(2)
  })

  it('adds local windows to a blank workspace', () => {
    let state = createInitialState('/tmp/home')
    state = workbenchReducer(state, { type: 'addPage' })
    const pageId = state.activePageId
    state = workbenchReducer(state, { type: 'addLocalWindow', pageId, kind: 'editor' })
    const paneId = collectPaneIds(state.pages[1].layout)[0]
    expect(state.apps[state.panes[paneId].appId]).toMatchObject({ kind: 'editor' })
    expect(state.pages[1].layout).toEqual({ type: 'pane', paneId })
  })

  it('manages workspaces and protects the final workspace', () => {
    let state = createInitialState('/tmp/home')
    state = workbenchReducer(state, { type: 'addPage' })
    const added = state.pages[state.pages.length - 1]
    expect(added.name).toBe('工作区 2')
    state = workbenchReducer(state, { type: 'renamePage', pageId: added.id, name: '  新页面  ' })
    expect(state.pages.find((page) => page.id === added.id)?.name).toBe('新页面')
    state = workbenchReducer(state, { type: 'deletePage', pageId: added.id })
    expect(state.pages.some((page) => page.id === added.id)).toBe(false)
    expect(workbenchReducer(state, { type: 'deletePage', pageId: state.pages[0].id })).toBe(state)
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

describe('moving windows between workspaces', () => {
  const zones: Array<Exclude<SnapZone, 'fill'>> = ['left', 'right', 'top', 'bottom']

  it.each(zones)('docks onto the %s half and keeps the moved window identity and buffers', (zone) => {
    let state = createInitialState('/tmp/home')
    const home = homePage(state)
    const editor = findPane(state, 'editor')
    const editorAppId = state.panes[editor].appId
    state = workbenchReducer(state, { type: 'openFile', paneId: editor, path: 'draft.md' })
    state = workbenchReducer(state, { type: 'docLoaded', path: 'draft.md', content: 'saved text' })
    state = workbenchReducer(state, { type: 'docChange', path: 'draft.md', content: 'unsaved draft' })
    state = workbenchReducer(state, { type: 'toggleExpand', paneId: editor })

    state = workbenchReducer(state, { type: 'addPage' })
    const targetId = state.pages[state.pages.length - 1].id
    state = workbenchReducer(state, { type: 'addLocalWindow', pageId: targetId, kind: 'files' })
    const targetPage = state.pages.find((page) => page.id === targetId)!
    const targetPane = paneOfKind(state, targetPage, 'files')

    state = workbenchReducer(state, {
      type: 'movePane',
      paneId: editor,
      targetPageId: targetId,
      targetPaneId: targetPane,
      zone,
    })
    expect(state.activePageId).toBe(targetId)
    expect(state.expandedPaneId).toBeNull()
    expect(state.panes[editor].appId).toBe(editorAppId)
    expect(state.apps[editorAppId]).toMatchObject({ kind: 'editor', filePath: 'draft.md' })
    expect(state.documents['draft.md'].content).toBe('unsaved draft')
    expect(isDocumentDirty(state.documents['draft.md'])).toBe(true)
    expect(collectPaneIds(state.pages.find((page) => page.id === home.id)!.layout)).not.toContain(editor)

    const rects = collectPaneRects(state.pages.find((page) => page.id === targetId)!.layout)
    const incoming = rects.find((entry) => entry.paneId === editor)!.rect
    const remaining = rects.find((entry) => entry.paneId === targetPane)!.rect
    if (zone === 'right') {
      expect(incoming).toMatchObject({ x: 0.5, y: 0, width: 0.5, height: 1 })
      expect(remaining).toMatchObject({ x: 0, y: 0, width: 0.5, height: 1 })
    } else if (zone === 'left') {
      expect(incoming).toMatchObject({ x: 0, y: 0, width: 0.5, height: 1 })
      expect(remaining).toMatchObject({ x: 0.5, y: 0, width: 0.5, height: 1 })
    } else if (zone === 'bottom') {
      expect(incoming).toMatchObject({ x: 0, y: 0.5, width: 1, height: 0.5 })
      expect(remaining).toMatchObject({ x: 0, y: 0, width: 1, height: 0.5 })
    } else {
      expect(incoming).toMatchObject({ x: 0, y: 0, width: 1, height: 0.5 })
      expect(remaining).toMatchObject({ x: 0, y: 0.5, width: 1, height: 0.5 })
    }
  })

  it('rearranges two windows inside one workspace without duplicating the pane', () => {
    let state = createInitialState('/tmp/home')
    const editor = findPane(state, 'editor')
    const terminal = findPane(state, 'terminal')
    const before = collectPaneIds(state.pages[0].layout).sort()
    state = workbenchReducer(state, {
      type: 'movePane',
      paneId: editor,
      targetPageId: state.pages[0].id,
      targetPaneId: terminal,
      zone: 'bottom',
    })
    expect(state.pages).toHaveLength(1)
    expect(collectPaneIds(state.pages[0].layout).sort()).toEqual(before)
    const rects = collectPaneRects(state.pages[0].layout)
    const incoming = rects.find((entry) => entry.paneId === editor)!.rect
    const target = rects.find((entry) => entry.paneId === terminal)!.rect
    expect(incoming.y).toBeCloseTo(target.y + target.height, 6)
    expect(incoming.height).toBeCloseTo(target.height, 6)
  })

  it('ignores a drop onto itself or an unknown target', () => {
    const state = createInitialState('/tmp/home')
    const editor = findPane(state, 'editor')
    expect(
      workbenchReducer(state, {
        type: 'movePane',
        paneId: editor,
        targetPageId: state.pages[0].id,
        targetPaneId: editor,
        zone: 'right',
      }),
    ).toBe(state)
    expect(
      workbenchReducer(state, {
        type: 'movePane',
        paneId: editor,
        targetPageId: state.pages[0].id,
        targetPaneId: 'missing',
        zone: 'right',
      }),
    ).toBe(state)
  })

  it('moves the only window of a workspace into another workspace and leaves its source empty', () => {
    let state = createInitialState('/tmp/home')
    const homeId = homePage(state).id
    const targetPane = findPane(state, 'editor')
    state = workbenchReducer(state, { type: 'addPage' })
    const sourceId = state.activePageId
    state = workbenchReducer(state, { type: 'addLocalWindow', pageId: sourceId, kind: 'files' })
    const sourcePage = state.pages.find((page) => page.id === sourceId)!
    const paneId = collectPaneIds(sourcePage.layout)[0]
    const appId = state.panes[paneId].appId
    state = workbenchReducer(state, {
      type: 'movePane',
      paneId,
      targetPageId: homeId,
      targetPaneId: targetPane,
      zone: 'right',
    })
    expect(state.pages).toHaveLength(2)
    expect(state.pages.find((page) => page.id === sourceId)?.layout).toBeNull()
    expect(state.activePageId).toBe(homeId)
    expect(state.panes[paneId].appId).toBe(appId)
    expect(collectPaneIds(state.pages.find((page) => page.id === homeId)?.layout)).toContain(paneId)
  })

  it('fills an empty workspace dropped onto anywhere inside it', () => {
    let state = createInitialState('/tmp/home')
    const homeId = homePage(state).id
    const editor = findPane(state, 'editor')
    state = workbenchReducer(state, { type: 'addPage' })
    const blankId = state.activePageId
    state = workbenchReducer(state, {
      type: 'movePane',
      paneId: editor,
      targetPageId: blankId,
      targetPaneId: null,
      zone: 'fill',
    })
    expect(state.pages.find((page) => page.id === blankId)?.layout).toEqual({ type: 'pane', paneId: editor })
    expect(collectPaneIds(state.pages.find((page) => page.id === homeId)?.layout)).not.toContain(editor)
    expect(state.activePageId).toBe(blankId)
  })

  it('moves a window into an explicitly created workspace containing only it', () => {
    let state = createInitialState('/tmp/home')
    const home = homePage(state)
    const editor = findPane(state, 'editor')
    const appId = state.panes[editor].appId
    state = workbenchReducer(state, { type: 'movePaneToNewWorkspace', paneId: editor, name: '编辑窗口' })
    expect(state.pages).toHaveLength(2)
    const created = state.pages[state.pages.length - 1]
    expect(created.name).toBe('编辑窗口')
    expect(created.layout).toEqual({ type: 'pane', paneId: editor })
    expect(state.activePageId).toBe(created.id)
    expect(state.panes[editor].appId).toBe(appId)
    expect(collectPaneIds(homePage(state).layout)).not.toContain(editor)
    expect(collectPaneIds(state.pages.find((page) => page.id === home.id)?.layout)).not.toContain(editor)

    const before = collectPaneIds(state.pages.find((page) => page.id === home.id)?.layout)
    state = workbenchReducer(state, { type: 'movePaneToNewWorkspace', paneId: editor })
    expect(state.pages).toHaveLength(3)
    expect(collectPaneIds(state.pages.find((page) => page.id === home.id)?.layout)).toEqual(before)
  })
})

describe('persistence contract', () => {
  it('round-trips only durable canvas fields and drops temporary expansion', () => {
    let state = createInitialState('/tmp/home')
    state = workbenchReducer(state, { type: 'toggleExpand', paneId: findPane(state, 'editor') })
    state = workbenchReducer(state, { type: 'addPage' })
    const snapshot = toPersistedState(state)
    expect('expandedPaneId' in snapshot).toBe(false)
    expect(isValidPersistedState(snapshot)).toBe(true)
    const restored = fromPersistedState(snapshot)
    expect(restored.expandedPaneId).toBeNull()
    expect(restored.pages).toEqual(state.pages)
    expect(restored.pages[1].layout).toBeNull()
    expect(restored.documents).toEqual(state.documents)
  })

  it('rejects malformed canvas state and ignores unknown extra fields', () => {
    const state = createInitialState('/tmp/home')
    expect(isValidPersistedState(toPersistedState(state))).toBe(true)
    expect(isValidPersistedState({ ...state, schemaVersion: 99 })).toBe(false)
    expect(isValidPersistedState({ ...state, pages: [] })).toBe(false)
    expect(isValidPersistedState({ ...state, activePageId: 'missing' })).toBe(false)
    expect(isValidPersistedState({ ...state, documents: null })).toBe(false)
    expect(isValidPersistedState({ ...state, pages: [{ ...state.pages[0], layout: 'broken' }] })).toBe(false)
    expect(isValidPersistedState({ ...state, dsh: { url: null }, windows: [], activeWindowId: 'home' })).toBe(true)
  })

  it('migrates valid schema 1 and schema 2 states to schema 3 without dropping layouts', () => {
    const current = toPersistedState(createInitialState('/tmp/home'))
    const v2: Record<string, unknown> = { ...current, schemaVersion: 2 }
    const migrated2 = migratePersistedState(v2)
    expect(migrated2).toMatchObject({ schemaVersion: 3, modeEnabled: false })
    expect(migrated2?.pages).toEqual(current.pages)
    expect(migrated2?.documents).toEqual(current.documents)

    const v2on: Record<string, unknown> = { ...v2, modeEnabled: true }
    expect(migratePersistedState(v2on)).toMatchObject({ schemaVersion: 3, modeEnabled: true })

    const v1: Record<string, unknown> = { ...current, schemaVersion: 1 }
    delete v1.modeEnabled
    const migrated1 = migratePersistedState(v1)
    expect(migrated1).toMatchObject({ schemaVersion: 3, modeEnabled: false })
    expect(migrated1?.pages).toEqual(current.pages)

    expect(migratePersistedState({ ...v2, workspaceRoot: 42 })).toBeNull()
    expect(migratePersistedState({ ...v2, apps: { broken: { kind: 'session' } } })).toBeNull()
  })
})
