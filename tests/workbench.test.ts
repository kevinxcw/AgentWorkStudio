import { describe, expect, it } from 'vitest'
import {
  createInitialState,
  fromPersistedState,
  isDocumentDirty,
  isValidPersistedState,
  migratePersistedState,
  paneDirectory,
  toPersistedState,
  workbenchReducer,
} from '../src/client/ui/state/workbench'
import {
  chooseInsertionSlot,
  collectPaneIds,
  collectPaneRects,
  largestPaneId,
  type LayoutRect,
} from '../src/client/ui/state/layout'
import { automaticPaneTitle } from '../src/client/ui/state/windowPresentation'
import type { LayoutNode, SnapZone } from '../src/shared/types'

const HOME = '/tmp/home'
const at = (name: string): string => `${HOME}/${name}`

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
    expect(state.schemaVersion).toBe(11)
    expect(state.editorSettings).toEqual({
      fontFamily: 'system',
      fontSize: 14,
      lineHeight: 1.75,
      codeFontFamily: 'system',
      tabSize: 2,
      wordWrap: true,
      lineNumbers: false,
    })
    expect(state.modeEnabled).toBe(false)
    expect(state.focusedPaneId).toBeNull()
    expect(state.terminalCwds).toEqual({})
    expect(Object.values(state.apps).map((app) => app.kind).sort()).toEqual(['editor', 'files', 'terminal'])
    for (const paneId of collectPaneIds(homePage(state).layout)) {
      expect(state.panes[paneId]).toBeDefined()
      expect(state.apps[state.panes[paneId].appId]).toBeDefined()
    }
    const apps = Object.values(state.apps)
    expect(apps.find((app) => app.kind === 'files')).toMatchObject({
      fileRoot: '/Users/example',
      showHidden: false,
    })
    expect(apps.find((app) => app.kind === 'editor')).toMatchObject({ directory: '/Users/example' })
    expect(apps.find((app) => app.kind === 'terminal')).toMatchObject({ directory: '/Users/example' })
    expect('dsh' in state).toBe(false)
  })

  it('switches pages without touching documents or transient expansion', () => {
    let state = createInitialState('/tmp/home')
    const editor = findPane(state, 'editor')
    state = workbenchReducer(state, { type: 'openFile', paneId: editor, path: at('notes/draft.md') })
    state = workbenchReducer(state, { type: 'docLoaded', path: at('notes/draft.md'), content: 'hello' })
    state = workbenchReducer(state, { type: 'toggleExpand', paneId: editor })
    expect(state.expandedPaneId).toBe(editor)
    state = workbenchReducer(state, { type: 'addPage' })
    const added = state.pages[state.pages.length - 1]
    expect(state.activePageId).toBe(added.id)
    expect(state.expandedPaneId).toBeNull()
    expect(state.documents[at('notes/draft.md')].content).toBe('hello')
    expect(state.apps[state.panes[editor].appId]).toMatchObject({
      filePath: at('notes/draft.md'),
      directory: at('notes'),
    })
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

  it('rolls up a window in place without changing its layout or sibling sizes in state', () => {
    let state = createInitialState('/tmp/home')
    const editor = findPane(state, 'editor')
    const files = findPane(state, 'files')
    const layoutBefore = JSON.stringify(state.pages)
    state = workbenchReducer(state, { type: 'toggleExpand', paneId: editor })
    state = workbenchReducer(state, { type: 'toggleCollapsed', paneId: editor })
    expect(state.collapsedPaneIds).toEqual([editor])
    expect(state.focusedPaneId).toBe(editor)
    expect(state.expandedPaneId).toBeNull()
    expect(JSON.stringify(state.pages)).toBe(layoutBefore)
    // A rolled-up pane cannot enter the separate full-screen overlay state.
    expect(workbenchReducer(state, { type: 'toggleExpand', paneId: editor })).toBe(state)
    state = workbenchReducer(state, { type: 'toggleCollapsed', paneId: files })
    expect(state.collapsedPaneIds).toEqual([editor, files])
    state = workbenchReducer(state, { type: 'toggleCollapsed', paneId: editor })
    expect(state.collapsedPaneIds).toEqual([files])
    expect(state.focusedPaneId).toBe(editor)
    expect(JSON.stringify(state.pages)).toBe(layoutBefore)
  })

  it('restores a collapsed pane when its existing Session is selected again', () => {
    let state = createInitialState('/tmp/home')
    state = workbenchReducer(state, {
      type: 'openSessionWindow',
      sessionId: 'session-a',
      title: 'Session A',
    })
    const sessionPane = state.focusedPaneId!
    state = workbenchReducer(state, { type: 'toggleCollapsed', paneId: sessionPane })
    const files = findPane(state, 'files')
    state = workbenchReducer(state, { type: 'focusPane', paneId: files })
    state = workbenchReducer(state, {
      type: 'openSessionWindow',
      sessionId: 'session-a',
      title: 'Session A',
    })
    expect(state.focusedPaneId).toBe(sessionPane)
    expect(state.collapsedPaneIds).not.toContain(sessionPane)
    expect(Object.values(state.apps).filter((app) => app.sessionId === 'session-a')).toHaveLength(1)
  })

  it('forgets collapsed ids when their pane or page is closed', () => {
    let state = createInitialState('/tmp/home')
    const editor = findPane(state, 'editor')
    const terminal = findPane(state, 'terminal')
    state = workbenchReducer(state, { type: 'toggleCollapsed', paneId: editor })
    state = workbenchReducer(state, { type: 'closePane', paneId: editor })
    expect(state.collapsedPaneIds).toEqual([])

    state = workbenchReducer(state, { type: 'toggleCollapsed', paneId: terminal })
    const pageId = homePage(state).id
    state = workbenchReducer(state, { type: 'addPage' })
    state = workbenchReducer(state, { type: 'deletePage', pageId })
    expect(state.pages).toHaveLength(1)
    expect(state.collapsedPaneIds).toEqual([])
  })

  it('creates a window beneath a standalone collapsed pane or an all-collapsed column', () => {
    let state = createInitialState(HOME)
    const home = homePage(state)
    const files = findPane(state, 'files')
    const editor = findPane(state, 'editor')
    const terminal = findPane(state, 'terminal')
    const rowLayout: LayoutNode = {
      type: 'split',
      id: 'root-row',
      direction: 'row',
      ratio: 0.5,
      first: { type: 'pane', paneId: files },
      second: { type: 'pane', paneId: terminal },
    }
    state = {
      ...state,
      pages: state.pages.map((page) => (page.id === home.id ? { ...page, layout: rowLayout } : page)),
    }
    state = workbenchReducer(state, { type: 'toggleCollapsed', paneId: terminal })
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'files', fileRoot: at('fresh-root'), showHidden: false },
      placement: { targetPaneId: null, zone: 'fill', blankTail: { kind: 'pane', id: terminal } },
    })
    let layout = homePage(state).layout as any
    const newPane = state.focusedPaneId!
    expect(newPane).not.toBe(terminal)
    expect(layout).toMatchObject({
      type: 'split',
      id: 'root-row',
      first: { type: 'pane', paneId: files },
      second: {
        type: 'split',
        direction: 'column',
        first: { type: 'pane', paneId: terminal },
        second: { type: 'pane', paneId: newPane },
      },
    })
    expect(state.apps[state.panes[newPane].appId]).toMatchObject({
      kind: 'files',
      fileRoot: at('fresh-root'),
    })
    expect(state.collapsedPaneIds).toEqual([terminal])

    const columnLayout: LayoutNode = {
      type: 'split',
      id: 'root-column',
      direction: 'column',
      ratio: 0.4,
      first: { type: 'pane', paneId: editor },
      second: { type: 'pane', paneId: terminal },
    }
    state = {
      ...state,
      pages: state.pages.map((page) =>
        page.id === home.id ? { ...page, layout: columnLayout } : page,
      ),
      collapsedPaneIds: [editor, terminal],
      focusedPaneId: null,
    }
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'browser' },
      placement: {
        targetPaneId: null,
        zone: 'fill',
        blankTail: { kind: 'split', id: 'root-column' },
      },
    })
    layout = homePage(state).layout as any
    const browserPane = state.focusedPaneId!
    expect(Object.values(state.apps).filter((app) => app.kind === 'browser')).toHaveLength(1)
    expect(layout).toMatchObject({
      type: 'split',
      direction: 'column',
      first: { type: 'split', id: 'root-column' },
      second: { type: 'pane', paneId: browserPane },
    })
    expect(state.collapsedPaneIds).toEqual([editor, terminal])
  })

  it('moves a window into a blank tail, expands it there, and rejects self/invalid targets', () => {
    let state = createInitialState(HOME)
    const home = homePage(state)
    const files = findPane(state, 'files')
    const terminal = findPane(state, 'terminal')
    const layout: LayoutNode = {
      type: 'split',
      id: 'tail-row',
      direction: 'row',
      ratio: 0.6,
      first: { type: 'pane', paneId: files },
      second: { type: 'pane', paneId: terminal },
    }
    state = {
      ...state,
      pages: state.pages.map((page) => (page.id === home.id ? { ...page, layout } : page)),
      collapsedPaneIds: [files, terminal],
    }
    const moved = workbenchReducer(state, {
      type: 'movePaneToBlankTail',
      paneId: files,
      targetPageId: home.id,
      target: { kind: 'pane', id: terminal },
    })
    expect((homePage(moved).layout as any)).toMatchObject({
      type: 'split',
      direction: 'column',
      first: { type: 'pane', paneId: terminal },
      second: { type: 'pane', paneId: files },
    })
    expect(moved.collapsedPaneIds).toEqual([terminal])
    expect(moved.focusedPaneId).toBe(files)
    expect(moved.panes[files]).toBeDefined()

    // An all-collapsed split target is only valid while every window in it is collapsed.
    const partiallyCollapsed = { ...state, collapsedPaneIds: [terminal] }
    expect(
      workbenchReducer(partiallyCollapsed, {
        type: 'movePaneToBlankTail',
        paneId: files,
        targetPageId: home.id,
        target: { kind: 'split', id: 'tail-row' },
      }),
    ).toBe(partiallyCollapsed)
    expect(
      workbenchReducer(state, {
        type: 'movePaneToBlankTail',
        paneId: terminal,
        targetPageId: home.id,
        target: { kind: 'pane', id: terminal },
      }),
    ).toBe(state)

    // Moving a pane from inside an all-collapsed column into its own tail is a no-op.
    const column: LayoutNode = {
      type: 'split',
      id: 'own-tail',
      direction: 'column',
      ratio: 0.5,
      first: { type: 'pane', paneId: files },
      second: { type: 'pane', paneId: terminal },
    }
    state = {
      ...state,
      pages: state.pages.map((page) => (page.id === home.id ? { ...page, layout: column } : page)),
      collapsedPaneIds: [files, terminal],
    }
    expect(
      workbenchReducer(state, {
        type: 'movePaneToBlankTail',
        paneId: files,
        targetPageId: home.id,
        target: { kind: 'split', id: 'own-tail' },
      }),
    ).toBe(state)
  })
})

describe('focus, window metadata, and directory contexts', () => {
  it('tracks the last interacted window per visible workspace and clears it on tab changes', () => {
    let state = createInitialState(HOME)
    const files = findPane(state, 'files')
    const editor = findPane(state, 'editor')
    expect(state.focusedPaneId).toBeNull()
    state = workbenchReducer(state, { type: 'focusPane', paneId: files })
    expect(state.focusedPaneId).toBe(files)
    state = workbenchReducer(state, { type: 'toggleExpand', paneId: editor })
    expect(state.focusedPaneId).toBe(editor)
    expect(state.expandedPaneId).toBe(editor)
    state = workbenchReducer(state, { type: 'addPage' })
    expect(state.focusedPaneId).toBeNull()
    expect(state.expandedPaneId).toBeNull()
    expect(workbenchReducer(state, { type: 'focusPane', paneId: editor })).toBe(state)
    expect(state.pages[0].layout).not.toBeNull()
    expect(largestPaneId(state.pages[0].layout)).toBe(editor)
  })

  it('uses custom window names without changing the directory subtitle', () => {
    let state = createInitialState('/Users/example')
    const files = findPane(state, 'files')
    state = workbenchReducer(state, { type: 'setFilesRoot', paneId: files, root: '/Users/example/data' })
    state = workbenchReducer(state, { type: 'renameWindow', paneId: files, title: '  数据目录  ' })
    expect(automaticPaneTitle(state, files)).toBe('数据目录')
    expect(paneDirectory(state, files)).toBe('/Users/example/data')
    state = workbenchReducer(state, { type: 'renameWindow', paneId: files, title: '   ' })
    expect(state.apps[state.panes[files].appId].customTitle).toBeUndefined()
    expect(automaticPaneTitle(state, files)).toBe('文件目录')
  })

  it('keeps file root and hidden preference independent per files window', () => {
    let state = createInitialState(HOME)
    const first = findPane(state, 'files')
    state = workbenchReducer(state, { type: 'setFilesRoot', paneId: first, root: at('data') })
    state = workbenchReducer(state, { type: 'setFilesShowHidden', paneId: first, showHidden: true })
    const target = findPane(state, 'editor')
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'files', fileRoot: at('other'), showHidden: false },
      placement: { targetPaneId: target, zone: 'right' },
    })
    const apps = Object.values(state.apps)
    const firstApp = state.apps[state.panes[first].appId]
    const secondPane = collectPaneIds(homePage(state).layout).find((paneId) => {
      const app = state.apps[state.panes[paneId].appId]
      return app.kind === 'files' && app.fileRoot === at('other')
    })!
    expect(firstApp).toMatchObject({ fileRoot: at('data'), showHidden: true })
    expect(state.apps[state.panes[secondPane].appId]).toMatchObject({
      fileRoot: at('other'),
      showHidden: false,
    })
    expect(Object.values(state.apps).filter((app) => app.kind === 'files')).toHaveLength(2)
    expect(apps).toHaveLength(Object.keys(state.apps).length)

    state = workbenchReducer(state, { type: 'setFilesShowHidden', paneId: first, showHidden: false })
    expect(state.apps[state.panes[first].appId].showHidden).toBe(false)
    expect(state.apps[state.panes[secondPane].appId].showHidden).toBe(false)
    const restored = fromPersistedState(toPersistedState(state))
    expect(restored.apps[state.panes[first].appId]).toMatchObject({ fileRoot: at('data') })
  })

  it('derives defaults from file roots, editor paths, terminal runtime cwd, and Session cwd', () => {
    let state = createInitialState('/Users/example')
    const files = findPane(state, 'files')
    const editor = findPane(state, 'editor')
    const terminal = findPane(state, 'terminal')
    state = workbenchReducer(state, { type: 'setFilesRoot', paneId: files, root: '/Users/example/data' })
    state = workbenchReducer(state, { type: 'openFile', paneId: editor, path: '/Users/example/work/main.ts' })
    state = workbenchReducer(state, { type: 'setTerminalCwd', paneId: terminal, cwd: '/Users/example/work/deep' })
    expect(paneDirectory(state, files)).toBe('/Users/example/data')
    expect(paneDirectory(state, editor)).toBe('/Users/example/work')
    expect(paneDirectory(state, terminal)).toBe('/Users/example/work/deep')

    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'session', sessionId: 's-new', title: 'Session', directory: '/Users/example/project' },
    })
    const sessionPane = collectPaneIds(homePage(state).layout).find(
      (paneId) => state.apps[state.panes[paneId].appId].sessionId === 's-new',
    )!
    expect(paneDirectory(state, sessionPane, { byId: { 's-new': { cwd: '/Users/example/project' } } }))
      .toBe('/Users/example/project')
    expect(paneDirectory(state, sessionPane)).toBe('/Users/example/project')

    state = workbenchReducer(state, { type: 'openNativeWindow', panelId: 'plugins', title: '插件' })
    const nativePane = paneOfKind(state, homePage(state), 'dsh-page')
    expect(paneDirectory(state, nativePane)).toBeUndefined()
    state = workbenchReducer(state, { type: 'closePane', paneId: terminal })
    expect(state.terminalCwds[terminal]).toBeUndefined()
  })
})

describe('unified new-window placement', () => {
  it('walks no-focus automatic allocation when createWindow omits placement', () => {
    let automatic = createInitialState(HOME)
    const automaticLayout = automatic.pages[0].layout
    if (!automaticLayout) throw new Error('expected an initial layout')
    const choice = chooseInsertionSlot(automaticLayout)
    if (!choice) throw new Error('expected an automatic insertion slot')
    automatic = workbenchReducer(automatic, {
      type: 'createWindow',
      spec: { kind: 'files', fileRoot: '/tmp/data' },
    })
    const automaticPane = automatic.focusedPaneId!
    expect(automaticPane).not.toBe(choice.targetPaneId)

    let explicit = createInitialState(HOME)
    const explicitLayout = explicit.pages[0].layout
    if (!explicitLayout) throw new Error('expected an initial layout')
    const explicitChoice = chooseInsertionSlot(explicitLayout)
    if (!explicitChoice) throw new Error('expected an automatic insertion slot')
    explicit = workbenchReducer(explicit, {
      type: 'createWindow',
      spec: { kind: 'files', fileRoot: '/tmp/data' },
      placement: { targetPaneId: explicitChoice.targetPaneId, zone: explicitChoice.zone },
    })
    expect(rectOf(automatic, automaticPane)).toEqual(
      rectOf(explicit, explicit.focusedPaneId!),
    )
  })

  it('creates a file window with initial settings in the chosen top half and removes it without a duplicate', () => {
    let state = createInitialState(HOME)
    const target = findPane(state, 'editor')
    const before = rectOf(state, target)
    const count = Object.keys(state.panes).length
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'files', fileRoot: '/tmp/data', showHidden: true },
      placement: { targetPaneId: target, zone: 'top' },
    })
    expect(Object.keys(state.panes)).toHaveLength(count + 1)
    const createdPane = state.focusedPaneId!
    expect(createdPane).not.toBe(target)
    expect(state.panes[createdPane]).toBeDefined()
    const created = rectOf(state, createdPane)
    expect(created.x).toBeCloseTo(before.x, 6)
    expect(created.y).toBeCloseTo(before.y, 6)
    expect(created.width).toBeCloseTo(before.width, 6)
    expect(created.height).toBeCloseTo(before.height / 2, 6)
    expect(rectOf(state, target).y).toBeCloseTo(before.y + before.height / 2, 6)
    expect(state.apps[state.panes[createdPane].appId]).toMatchObject({
      kind: 'files',
      fileRoot: '/tmp/data',
      showHidden: true,
    })
    expect(state.activePageId).toBe(homePage(state).id)
  })

  it('creates editor and terminal windows at all four sides with their requested directory context', () => {
    const zones = ['left', 'right', 'top', 'bottom'] as const
    for (const zone of zones) {
      let state = createInitialState(HOME)
      const target = findPane(state, 'editor')
      const before = rectOf(state, target)
      state = workbenchReducer(state, {
        type: 'createWindow',
        spec: {
          kind: 'terminal',
          directory: '/tmp/custom/terminal',
        },
        placement: { targetPaneId: target, zone },
      })
      const createdPane = state.focusedPaneId!
      expect(state.apps[state.panes[createdPane].appId]).toMatchObject({
        kind: 'terminal',
        directory: '/tmp/custom/terminal',
      })
      expect(state.terminalCwds[createdPane]).toBe('/tmp/custom/terminal')
      const created = rectOf(state, createdPane)
      const original = rectOf(state, target)
      if (zone === 'left') {
        expect(created).toMatchObject({ x: before.x, y: before.y, width: before.width / 2, height: before.height })
        expect(original.x).toBeCloseTo(before.x + before.width / 2, 6)
      } else if (zone === 'right') {
        expect(original.x).toBeCloseTo(before.x, 6)
        expect(created).toMatchObject({ y: before.y, width: before.width / 2, height: before.height })
        expect(created.x).toBeCloseTo(before.x + before.width / 2, 6)
      } else if (zone === 'top') {
        expect(created).toMatchObject({ x: before.x, y: before.y, width: before.width, height: before.height / 2 })
        expect(original.y).toBeCloseTo(before.y + before.height / 2, 6)
      } else {
        expect(original.y).toBeCloseTo(before.y, 6)
        expect(created).toMatchObject({ x: before.x, width: before.width, height: before.height / 2 })
        expect(created.y).toBeCloseTo(before.y + before.height / 2, 6)
      }
    }
  })

  it('fills an empty workspace and accepts editor file plus Session and native-page specs', () => {
    let state = createInitialState(HOME)
    state = workbenchReducer(state, { type: 'addPage' })
    const blank = state.activePageId
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: {
        kind: 'editor',
        filePath: '/tmp/data/config.toml',
        directory: '/tmp/data',
      },
      placement: { targetPaneId: null, zone: 'fill' },
    })
    expect(state.pages.find((page) => page.id === blank)?.layout?.type).toBe('pane')
    expect(state.pages.find((page) => page.id === blank)?.layout).toEqual({
      type: 'pane',
      paneId: state.focusedPaneId,
    })
    expect(state.documents['/tmp/data/config.toml']).toBeDefined()
    expect(state.focusedPaneId).not.toBeNull()
    const editorPane = state.focusedPaneId!

    state = workbenchReducer(state, { type: 'addPage' })
    const sessionPage = state.activePageId
    state = workbenchReducer(state, {
      type: 'openSessionWindow',
      sessionId: 'session-a',
      title: 'Session A',
    })
    const sessionPane = state.focusedPaneId!
    const layoutBefore = state.pages.find((page) => page.id === sessionPage)?.layout
    const paneCountBefore = Object.keys(state.panes).length

    state = workbenchReducer(state, { type: 'setActivePage', pageId: homePage(state).id })
    const duplicate = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'session', sessionId: 'session-a', title: 'Session A' },
      placement: { targetPaneId: editorPane, zone: 'left' },
    })
    expect(duplicate.activePageId).toBe(sessionPage)
    expect(duplicate.focusedPaneId).toBe(sessionPane)
    expect(duplicate.pages.find((page) => page.id === sessionPage)?.layout).toBe(layoutBefore)
    expect(Object.keys(duplicate.panes)).toHaveLength(paneCountBefore)

    state = workbenchReducer(state, { type: 'addPage' })
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'session', sessionId: 'session-new', title: '新会话', directory: '/tmp/data' },
      placement: { targetPaneId: null, zone: 'fill' },
    })
    expect(state.apps[state.panes[state.focusedPaneId!].appId]).toMatchObject({
      kind: 'session',
      sessionId: 'session-new',
      directory: '/tmp/data',
    })
    state = workbenchReducer(state, { type: 'addPage' })
    const thirdPage = state.activePageId
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'dsh-page', panelId: 'plugins', title: '插件' },
      placement: { targetPaneId: null, zone: 'fill' },
    })
    expect(state.pages.find((page) => page.id === thirdPage)?.layout?.type).toBe('pane')
    expect(state.apps[state.panes[state.focusedPaneId!].appId]).toMatchObject({
      kind: 'dsh-page',
      panelId: 'plugins',
    })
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
    state = workbenchReducer(state, { type: 'openFile', paneId: editor, path: at('one.md') })
    state = workbenchReducer(state, { type: 'closePane', paneId: editor })
    expect(state.panes[editor]).toBeUndefined()
    expect(state.apps[appId]).toBeUndefined()
    expect(state.documents[at('one.md')]).toBeUndefined()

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
    const note = at('docs/note.md')
    state = workbenchReducer(state, { type: 'openFile', paneId: pane, path: note })
    state = workbenchReducer(state, { type: 'docLoaded', path: note, content: 'one' })
    expect(isDocumentDirty(state.documents[note])).toBe(false)
    state = workbenchReducer(state, { type: 'docChange', path: note, content: 'two' })
    expect(isDocumentDirty(state.documents[note])).toBe(true)
    state = workbenchReducer(state, { type: 'docChange', path: note, content: 'three' })
    state = workbenchReducer(state, { type: 'docSaved', path: note, savedContent: 'two', savedAt: 1 })
    expect(state.documents[note].content).toBe('three')
    expect(isDocumentDirty(state.documents[note])).toBe(true)
  })

  it('opens files in an existing editor or splits a new editor when none exists', () => {
    let state = createInitialState('/tmp/home')
    const editor = findPane(state, 'editor')
    const files = findPane(state, 'files')
    state = workbenchReducer(state, { type: 'openFileSmart', fromPaneId: files, path: at('first.md') })
    expect(state.apps[state.panes[editor].appId].filePath).toBe(at('first.md'))

    state = workbenchReducer(state, { type: 'addPage' })
    const added = state.pages[state.pages.length - 1]
    state = workbenchReducer(state, { type: 'addLocalWindow', pageId: added.id, kind: 'files' })
    const filesOnly = collectPaneIds(state.pages[state.pages.length - 1].layout)[0]
    const before = Object.keys(state.panes).length
    state = workbenchReducer(state, { type: 'openFileSmart', fromPaneId: filesOnly, path: at('second.md') })
    expect(Object.keys(state.panes)).toHaveLength(before + 1)
    expect(Object.values(state.apps).some((app) => app.kind === 'editor' && app.filePath === at('second.md'))).toBe(true)
  })

  it('shares one buffer across editor panes and only refreshes clean buffers', () => {
    let state = createInitialState('/tmp/home')
    const editor = findPane(state, 'editor')
    state = workbenchReducer(state, { type: 'openFile', paneId: editor, path: at('shared.md') })
    state = workbenchReducer(state, { type: 'docLoaded', path: at('shared.md'), content: 'initial' })
    state = workbenchReducer(state, { type: 'splitPane', targetPaneId: editor, direction: 'row', kind: 'editor' })
    const second = Object.keys(state.panes).find(
      (id) => id !== editor && state.apps[state.panes[id].appId]?.kind === 'editor',
    )!
    state = workbenchReducer(state, { type: 'openFile', paneId: second, path: at('shared.md') })
    state = workbenchReducer(state, { type: 'docChange', path: at('shared.md'), content: 'changed' })
    expect(state.documents[at('shared.md')].content).toBe('changed')
    expect(workbenchReducer(state, { type: 'docRefresh', path: at('shared.md'), content: 'external' })).toBe(state)
  })

  it('retries a failed load', () => {
    let state = createInitialState('/tmp/home')
    const pane = findPane(state, 'editor')
    state = workbenchReducer(state, { type: 'openFile', paneId: pane, path: at('x.bin') })
    state = workbenchReducer(state, { type: 'docLoadError', path: at('x.bin'), error: 'binary' })
    expect(state.documents[at('x.bin')].status).toBe('error')
    state = workbenchReducer(state, { type: 'docRetry', path: at('x.bin') })
    expect(state.documents[at('x.bin')].status).toBe('loading')
    expect(state.documents[at('x.bin')].error).toBeUndefined()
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
    expect(blank.name).toBe('工作区')
    expect(blank.workspaceNo).toBe(2)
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
    expect(added.name).toBe('工作区')
    expect(added.workspaceNo).toBe(2)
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
    state = workbenchReducer(state, { type: 'openFile', paneId: editor, path: at('draft.md') })
    state = workbenchReducer(state, { type: 'docLoaded', path: at('draft.md'), content: 'saved text' })
    state = workbenchReducer(state, { type: 'docChange', path: at('draft.md'), content: 'unsaved draft' })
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
    expect(state.apps[editorAppId]).toMatchObject({ kind: 'editor', filePath: at('draft.md') })
    expect(state.documents[at('draft.md')].content).toBe('unsaved draft')
    expect(isDocumentDirty(state.documents[at('draft.md')])).toBe(true)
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
    state = workbenchReducer(state, { type: 'toggleCollapsed', paneId: findPane(state, 'terminal') })
    state = workbenchReducer(state, {
      type: 'setTerminalCwd',
      paneId: findPane(state, 'terminal'),
      cwd: '/tmp/elsewhere',
    })
    state = workbenchReducer(state, { type: 'addPage' })
    const snapshot = toPersistedState(state)
    expect('expandedPaneId' in snapshot).toBe(false)
    expect('collapsedPaneIds' in snapshot).toBe(false)
    expect('focusedPaneId' in snapshot).toBe(false)
    expect('terminalCwds' in snapshot).toBe(false)
    expect(isValidPersistedState(snapshot)).toBe(true)
    const restored = fromPersistedState(snapshot)
    expect(restored.expandedPaneId).toBeNull()
    expect(restored.collapsedPaneIds).toEqual([])
    expect(restored.focusedPaneId).toBeNull()
    expect(restored.terminalCwds).toEqual({})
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

  it('migrates schema 3 per-window settings to the current absolute-path state and preserves documents', () => {
    let state = createInitialState('/Users/example')
    const editor = findPane(state, 'editor')
    const editorAppId = state.panes[editor].appId
    const absolute = '/Users/example/notes/draft.md'
    state = workbenchReducer(state, { type: 'openFile', paneId: editor, path: absolute })
    state = workbenchReducer(state, { type: 'docLoaded', path: absolute, content: '# draft\n' })
    const legacy = JSON.parse(JSON.stringify(toPersistedState(state))) as Record<string, any>
    legacy.schemaVersion = 3
    for (const app of Object.values(legacy.apps) as Array<Record<string, any>>) {
      delete app.customTitle
      if (app.kind === 'files') {
        delete app.fileRoot
        delete app.showHidden
      }
      if (app.kind === 'editor') {
        delete app.directory
        if (app.filePath === absolute) app.filePath = 'notes/draft.md'
      }
      if (app.kind === 'terminal' || app.kind === 'session') delete app.directory
    }
    const legacyDocument = legacy.documents[absolute]
    delete legacyDocument.path
    legacy.documents = { 'notes/draft.md': { ...legacyDocument, path: 'notes/draft.md' } }

    const migrated = migratePersistedState(legacy)!
    expect(migrated.schemaVersion).toBe(11)
    expect(migrated.editorSettings).toEqual(toPersistedState(createInitialState('/tmp/home')).editorSettings)
    expect(migrated.apps[editorAppId]).toMatchObject({
      kind: 'editor',
      filePath: absolute,
      directory: '/Users/example/notes',
    })
    expect(migrated.documents[absolute]).toMatchObject({
      path: absolute,
      content: '# draft\n',
      status: 'ready',
    })
    expect(migrated.documents['notes/draft.md']).toBeUndefined()
    expect(Object.values(migrated.apps).find((app) => app.kind === 'files')).toMatchObject({
      fileRoot: '/Users/example',
      showHidden: false,
    })
    expect(Object.values(migrated.apps).find((app) => app.kind === 'terminal')).toMatchObject({
      directory: '/Users/example',
    })
    expect(isValidPersistedState(migrated)).toBe(true)
  })

  it('migrates valid schema 1 through schema 4 without dropping layouts or documents', () => {
    const current = toPersistedState(createInitialState('/tmp/home'))
    const v2: Record<string, unknown> = { ...current, schemaVersion: 2 }
    const migrated2 = migratePersistedState(v2)
    expect(migrated2).toMatchObject({ schemaVersion: 11, modeEnabled: false })
    expect(migrated2?.pages).toEqual(current.pages)
    expect(migrated2?.documents).toEqual(current.documents)

    const v2on: Record<string, unknown> = { ...v2, modeEnabled: true }
    expect(migratePersistedState(v2on)).toMatchObject({ schemaVersion: 11, modeEnabled: true })

    const v1: Record<string, unknown> = { ...current, schemaVersion: 1 }
    delete v1.modeEnabled
    const migrated1 = migratePersistedState(v1)
    expect(migrated1).toMatchObject({ schemaVersion: 11, modeEnabled: false })
    expect(migrated1?.pages).toEqual(current.pages)

    const v3 = { ...current, schemaVersion: 3 }
    expect(migratePersistedState(v3)).toMatchObject({ schemaVersion: 11 })

    const v4 = { ...current, schemaVersion: 4 }
    expect(migratePersistedState(v4)).toMatchObject({ schemaVersion: 11 })

    expect(migratePersistedState({ ...v2, workspaceRoot: 42 })).toBeNull()
    expect(migratePersistedState({ ...v2, apps: { broken: { kind: 'session' } } })).toBeNull()
  })
})

describe('file-type windows and Markdown view modes', () => {
  it('creates a read-only image window without a text document buffer', () => {
    let state = createInitialState(HOME)
    const target = findPane(state, 'editor')
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: {
        kind: 'image',
        filePath: at('pics/photo.png'),
        directory: at('pics'),
      },
      placement: { targetPaneId: target, zone: 'right' },
    })
    const paneId = state.focusedPaneId!
    const app = state.apps[state.panes[paneId].appId]
    expect(app).toMatchObject({
      kind: 'image',
      filePath: at('pics/photo.png'),
      directory: at('pics'),
    })
    expect('markdownViewMode' in app).toBe(false)
    expect(state.documents[at('pics/photo.png')]).toBeUndefined()
    expect(automaticPaneTitle(state, paneId)).toBe('photo.png')
    expect(paneDirectory(state, paneId)).toBe(at('pics'))
    const restored = fromPersistedState(toPersistedState(state))
    expect(restored.apps[app.id]).toEqual(app)
    expect(isValidPersistedState(toPersistedState(state))).toBe(true)

    const broken = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'image', filePath: at('missing.png'), directory: '' },
    })
    expect(broken).toBe(state)
  })

  it('opens clicked images in an image viewer and reuses that viewer for another image', () => {
    let state = createInitialState(HOME)
    const files = findPane(state, 'files')
    const editor = findPane(state, 'editor')
    state = workbenchReducer(state, {
      type: 'openFileSmart',
      fromPaneId: files,
      path: at('pics/one.png'),
    })
    const imagePane = Object.keys(state.apps).length
      ? collectPaneIds(homePage(state).layout).find(
          (paneId) => state.apps[state.panes[paneId].appId]?.kind === 'image',
        )!
      : ''
    expect(imagePane).not.toBe('')
    expect(state.focusedPaneId).toBe(imagePane)
    expect(state.documents[at('pics/one.png')]).toBeUndefined()
    expect(state.apps[state.panes[editor].appId].filePath).toBeUndefined()

    state = workbenchReducer(state, {
      type: 'openFileSmart',
      fromPaneId: files,
      path: at('pics/two.webp'),
    })
    expect(Object.values(state.apps).filter((app) => app.kind === 'image')).toHaveLength(1)
    expect(state.apps[state.panes[imagePane].appId]).toMatchObject({
      kind: 'image',
      filePath: at('pics/two.webp'),
      directory: at('pics'),
    })
    expect(state.documents[at('pics/two.webp')]).toBeUndefined()

    state = workbenchReducer(state, { type: 'focusPane', paneId: files })
    state = workbenchReducer(state, {
      type: 'openFileSmart',
      fromPaneId: files,
      path: at('pics/one.png'),
    })
    expect(state.focusedPaneId).toBe(imagePane)
    expect(state.apps[state.panes[imagePane].appId].filePath).toBe(at('pics/one.png'))

    state = workbenchReducer(state, {
      type: 'openFileSmart',
      fromPaneId: files,
      path: at('notes/story.md'),
    })
    expect(state.apps[state.panes[editor].appId].filePath).toBe(at('notes/story.md'))
    expect(state.documents[at('notes/story.md')].status).toBe('loading')
  })

  it('persists Markdown source/read/edit per editor window without touching document bytes', () => {
    let state = createInitialState(HOME)
    const first = findPane(state, 'editor')
    const firstAppId = state.panes[first].appId
    const sourcePath = at('notes/story.md')
    state = workbenchReducer(state, { type: 'openFile', paneId: first, path: sourcePath })
    state = workbenchReducer(state, { type: 'docLoaded', path: sourcePath, content: '# story\n' })
    expect(state.apps[firstAppId].markdownViewMode).toBeUndefined()

    state = workbenchReducer(state, { type: 'setMarkdownViewMode', paneId: first, mode: 'source' })
    expect(state.apps[firstAppId].markdownViewMode).toBe('source')
    const contentBeforeSwitch = state.documents[sourcePath].content
    state = workbenchReducer(state, { type: 'setMarkdownViewMode', paneId: first, mode: 'read' })
    expect(state.apps[firstAppId].markdownViewMode).toBe('read')
    expect(state.documents[sourcePath].content).toBe(contentBeforeSwitch)

    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'editor', directory: at('other') },
    })
    const second = state.focusedPaneId!
    const secondAppId = state.panes[second].appId
    expect(state.apps[secondAppId].markdownViewMode).toBeUndefined()
    state = workbenchReducer(state, { type: 'setMarkdownViewMode', paneId: second, mode: 'edit' })
    expect(state.apps[firstAppId].markdownViewMode).toBe('read')
    expect(state.apps[secondAppId].markdownViewMode).toBe('edit')
    state = workbenchReducer(state, { type: 'setMarkdownViewMode', paneId: first, mode: 'bogus' as any })
    expect(state.apps[firstAppId].markdownViewMode).toBe('read')

    const snapshot = toPersistedState(state)
    const restored = fromPersistedState(snapshot)
    expect(restored.apps[firstAppId].markdownViewMode).toBe('read')
    expect(restored.apps[secondAppId].markdownViewMode).toBe('edit')
    expect(restored.documents[sourcePath].content).toBe('# story\n')

    const malformed: Record<string, any> = JSON.parse(JSON.stringify(snapshot))
    malformed.apps[firstAppId].markdownViewMode = 'split-preview'
    expect(isValidPersistedState(malformed)).toBe(false)
  })

  it('opens PDF/Office documents in a read-only window while CSV stays editable', () => {
    let state = createInitialState(HOME)
    const files = findPane(state, 'files')
    const editor = findPane(state, 'editor')
    state = workbenchReducer(state, {
      type: 'openFileSmart',
      fromPaneId: files,
      path: at('docs/report.pdf'),
    })
    const documentPane = state.focusedPaneId!
    expect(state.apps[state.panes[documentPane].appId]).toMatchObject({
      kind: 'document',
      filePath: at('docs/report.pdf'),
      directory: at('docs'),
    })
    expect(state.documents[at('docs/report.pdf')]).toBeUndefined()
    expect(automaticPaneTitle(state, documentPane)).toBe('report.pdf')
    expect(paneDirectory(state, documentPane)).toBe(at('docs'))
    expect(isValidPersistedState(toPersistedState(state))).toBe(true)

    state = workbenchReducer(state, {
      type: 'openFileSmart',
      fromPaneId: files,
      path: at('docs/slides.pptx'),
    })
    expect(state.focusedPaneId).toBe(documentPane)
    expect(state.apps[state.panes[documentPane].appId].filePath).toBe(at('docs/slides.pptx'))
    expect(Object.values(state.apps).filter((app) => app.kind === 'document')).toHaveLength(1)

    const csv = at('docs/data.csv')
    state = workbenchReducer(state, { type: 'openFileSmart', fromPaneId: files, path: csv })
    expect(state.focusedPaneId).toBe(editor)
    expect(state.documents[csv].status).toBe('loading')
    expect(Object.values(state.apps).filter((app) => app.kind === 'document')).toHaveLength(1)
    expect(workbenchReducer(state, {
      type: 'openDocument',
      paneId: documentPane,
      path: csv,
    })).toBe(state)
  })

  it('shares validated editor settings globally without touching documents or window modes', () => {
    let state = createInitialState(HOME)
    const first = findPane(state, 'editor')
    const source = at('notes/shared.md')
    state = workbenchReducer(state, { type: 'openFile', paneId: first, path: source })
    state = workbenchReducer(state, { type: 'docLoaded', path: source, content: '# shared\n' })
    state = workbenchReducer(state, { type: 'setMarkdownViewMode', paneId: first, mode: 'read' })
    const documentsBefore = state.documents
    const settings = {
      ...state.editorSettings,
      fontFamily: 'serif' as const,
      fontSize: 18,
      lineHeight: 1.9,
      tabSize: 4,
      wordWrap: false,
      lineNumbers: true,
    }
    state = workbenchReducer(state, { type: 'setEditorSettings', settings })
    expect(state.editorSettings).toEqual(settings)
    expect(state.documents).toBe(documentsBefore)
    expect(state.apps[state.panes[first].appId].markdownViewMode).toBe('read')
    expect(state.apps[state.panes[first].appId].filePath).toBe(source)

    const invalid = workbenchReducer(state, {
      type: 'setEditorSettings',
      settings: { ...settings, fontSize: 100 },
    })
    expect(invalid).toBe(state)
    state = workbenchReducer(state, { type: 'setEditorSettings', settings: { ...settings, fontSize: 100 } })
    expect(state.editorSettings.fontSize).toBe(18)

    const restored = fromPersistedState(toPersistedState(state))
    expect(restored.editorSettings).toEqual(settings)
    expect(restored.documents[source].content).toBe('# shared\n')
    state = workbenchReducer(restored, { type: 'resetEditorSettings' })
    expect(state.editorSettings).toEqual(createInitialState(HOME).editorSettings)
  })

  it('adds default editor settings when migrating a schema 5 snapshot', () => {
    const current = toPersistedState(createInitialState(HOME))
    const legacy: Record<string, any> = JSON.parse(JSON.stringify(current))
    legacy.schemaVersion = 5
    delete legacy.editorSettings
    const migrated = migratePersistedState(legacy)
    expect(migrated?.schemaVersion).toBe(11)
    expect(migrated?.editorSettings).toEqual(current.editorSettings)
    expect(migrated?.pages).toEqual(current.pages)
    expect(migrated?.apps).toEqual(current.apps)

    const missingSettings = { ...current } as Record<string, any>
    delete missingSettings.editorSettings
    expect(isValidPersistedState(missingSettings)).toBe(false)
    const invalidSettings = { ...current, editorSettings: { ...current.editorSettings, lineHeight: 0.2 } }
    expect(isValidPersistedState(invalidSettings)).toBe(false)
  })
})

describe('schema 8 per-window view state, windows and linked navigation', () => {
  it('persists per-window UI state and removes it when a window or workspace is closed', () => {
    let state = createInitialState(HOME)
    const files = findPane(state, 'files')
    const editor = findPane(state, 'editor')
    state = workbenchReducer(state, {
      type: 'updatePaneUi',
      paneId: files,
      patch: {
        filesExpandedPaths: [at('docs'), at('docs/deep')],
        filesScrollTop: 180.4,
      },
    })
    state = workbenchReducer(state, {
      type: 'updatePaneUi',
      paneId: editor,
      patch: { editorPath: at('notes/a.md'), editorAnchor: 12, editorHead: 14, editorScrollTop: 64 },
    })
    expect(state.paneUi[files]).toMatchObject({
      filesExpandedPaths: [at('docs'), at('docs/deep')],
      filesScrollTop: 180.4,
    })
    const snapshot = toPersistedState(state)
    expect(snapshot.paneUi[editor].editorPath).toBe(at('notes/a.md'))
    expect(isValidPersistedState(snapshot)).toBe(true)
    const restored = fromPersistedState(snapshot)
    expect(restored.paneUi).toEqual(state.paneUi)

    state = workbenchReducer(state, {
      type: 'updatePaneUi',
      paneId: editor,
      patch: { editorAnchor: undefined, editorHead: 3 },
    })
    expect(state.paneUi[editor].editorAnchor).toBeUndefined()
    expect(state.paneUi[editor].editorHead).toBe(3)
    expect(workbenchReducer(state, {
      type: 'updatePaneUi',
      paneId: 'missing-pane',
      patch: { imageZoom: 1.2 },
    })).toBe(state)

    state = workbenchReducer(state, {
      type: 'setFilesRoot',
      paneId: files,
      root: at('other'),
    })
    expect(state.paneUi[files]).toBeUndefined()

    const documentState = workbenchReducer(state, {
      type: 'updatePaneUi',
      paneId: editor,
      patch: { documentZoomMode: 'custom', documentScale: 1.35 },
    })
    state = workbenchReducer(documentState, { type: 'closePane', paneId: editor })
    expect(state.paneUi[editor]).toBeUndefined()

    state = workbenchReducer(state, { type: 'addPage' })
    const addedPage = state.pages[state.pages.length - 1]
    state = workbenchReducer(state, { type: 'createWindow', spec: { kind: 'image', directory: at('pics'), filePath: at('pics/a.png') } })
    const imagePane = state.focusedPaneId!
    state = workbenchReducer(state, { type: 'updatePaneUi', paneId: imagePane, patch: { imageZoom: 1.5 } })
    state = workbenchReducer(state, { type: 'deletePage', pageId: addedPage.id })
    expect(state.panes[imagePane]).toBeUndefined()
    expect(state.paneUi[imagePane]).toBeUndefined()
    expect(state.paneUi[files]).toBeUndefined()
  })

  it('migrates schema 6 by adding an empty pane UI map without touching documents or layout', () => {
    const current = toPersistedState(createInitialState(HOME))
    const legacy: Record<string, any> = JSON.parse(JSON.stringify(current))
    legacy.schemaVersion = 6
    delete legacy.paneUi
    const migrated = migratePersistedState(legacy)!
    expect(migrated.schemaVersion).toBe(11)
    expect(migrated.paneUi).toEqual({})
    expect(migrated.pages).toEqual(current.pages)
    expect(migrated.documents).toEqual(current.documents)
    expect(migrated.editorSettings).toEqual(current.editorSettings)
    expect(isValidPersistedState(migrated)).toBe(true)

    expect(isValidPersistedState({ ...current, paneUi: null })).toBe(false)
    expect(isValidPersistedState({ ...current, paneUi: { p: { filesExpandedPaths: ['relative'] } } })).toBe(false)
    expect(isValidPersistedState({ ...current, paneUi: { p: { editorAnchor: -1 } } })).toBe(false)
    expect(isValidPersistedState({ ...current, paneUi: { p: { documentScale: 99 } } })).toBe(false)
    expect(isValidPersistedState({
      ...current,
      paneUi: { p: { documentZoomMode: 'custom', documentScale: 1.2, imageZoom: 'fit' } },
    })).toBe(true)
  })

  it('migrates valid schema 7 state without changing its windows', () => {
    const current = toPersistedState(createInitialState(HOME))
    const legacy: Record<string, any> = JSON.parse(JSON.stringify(current))
    legacy.schemaVersion = 7
    const migrated = migratePersistedState(legacy)!
    expect(migrated.schemaVersion).toBe(11)
    expect(migrated.pages).toEqual(current.pages)
    expect(migrated.apps).toEqual(current.apps)
    expect(migrated.documents).toEqual(current.documents)
    expect(migrated.paneUi).toEqual(current.paneUi)
    expect(isValidPersistedState(migrated)).toBe(true)
  })

  it('opens subagent Session windows with their durable parent route and dedupes the child', () => {
    let state = createInitialState(HOME)
    state = workbenchReducer(state, {
      type: 'openSessionWindow',
      sessionId: 'child-a',
      title: 'Child A',
      parentSessionId: 'parent-a',
      mode: 'continuable',
    })
    const app = Object.values(state.apps).find((candidate) => candidate.sessionId === 'child-a')!
    expect(app).toMatchObject({
      kind: 'session',
      sessionId: 'child-a',
      sessionParentId: 'parent-a',
      sessionMode: 'continuable',
    })
    state = workbenchReducer(state, {
      type: 'openSessionWindow',
      sessionId: 'child-a',
      title: 'Other title',
      parentSessionId: 'parent-a',
      mode: 'continuable',
    })
    expect(Object.values(state.apps).filter((candidate) => candidate.sessionId === 'child-a')).toHaveLength(1)
    expect(isValidPersistedState(toPersistedState(state))).toBe(true)

    const badParent = { ...app, sessionParentId: '', sessionMode: 'continuable' }
    const badMode = { ...app, sessionParentId: 'parent-a', sessionMode: 'made-up' }
    expect(isValidPersistedState({
      ...toPersistedState(state),
      apps: { ...state.apps, [app.id]: badParent },
    })).toBe(false)
    expect(isValidPersistedState({
      ...toPersistedState(state),
      apps: { ...state.apps, [app.id]: badMode },
    })).toBe(false)
  })

  it('bridges DSH terminal windows by identifying one terminal without duplicates', () => {
    let state = createInitialState(HOME)
    state = workbenchReducer(state, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-a',
      terminalId: 'terminal-1',
      title: 'Agent terminal',
      directory: HOME,
    })
    const app = Object.values(state.apps).find((candidate) => candidate.kind === 'dsh-terminal')!
    expect(app).toMatchObject({
      kind: 'dsh-terminal',
      sessionId: 'session-a',
      dshTerminalId: 'terminal-1',
      title: 'Agent terminal',
      directory: HOME,
    })
    const count = Object.keys(state.apps).length
    state = workbenchReducer(state, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-a',
      terminalId: 'terminal-1',
    })
    expect(Object.keys(state.apps)).toHaveLength(count)
    expect(state.focusedPaneId).toBeTruthy()
    expect(isValidPersistedState(toPersistedState(state))).toBe(true)

    state = workbenchReducer(state, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-a',
      shellPath: '/bin/zsh',
    })
    const fresh = Object.values(state.apps).filter((candidate) => candidate.kind === 'dsh-terminal')
    expect(fresh).toHaveLength(2)
    expect(fresh.some((candidate) => candidate.dshShellPath === '/bin/zsh')).toBe(true)

    expect(isValidPersistedState({
      ...toPersistedState(state),
      apps: { ...state.apps, [app.id]: { ...app, sessionId: '' } },
    })).toBe(false)
    expect(isValidPersistedState({
      ...toPersistedState(state),
      apps: { ...state.apps, [app.id]: { ...app, dshTerminalId: '' } },
    })).toBe(false)
  })

  it('opens a linked file in a new split window instead of replacing an unrelated editor, then reuses exact matches', () => {
    let state = createInitialState(HOME)
    const files = findPane(state, 'files')
    const originalEditor = findPane(state, 'editor')
    const originalPaneCount = Object.keys(state.panes).length
    const target = at('docs/guide.md')
    state = workbenchReducer(state, {
      type: 'openFile',
      paneId: originalEditor,
      path: at('other/draft.md'),
    })
    state = workbenchReducer(state, {
      type: 'openLinkedFile',
      fromPaneId: files,
      path: target,
    })
    const newPane = state.focusedPaneId!
    expect(newPane).not.toBe(files)
    expect(newPane).not.toBe(originalEditor)
    expect(Object.keys(state.panes)).toHaveLength(originalPaneCount + 1)
    expect(state.apps[state.panes[originalEditor].appId].filePath).toBe(at('other/draft.md'))
    expect(state.apps[state.panes[newPane].appId]).toMatchObject({
      kind: 'editor',
      filePath: target,
      directory: at('docs'),
    })
    expect(state.documents[target].status).toBe('loading')

    state = workbenchReducer(state, { type: 'focusPane', paneId: files })
    state = workbenchReducer(state, {
      type: 'openLinkedFile',
      fromPaneId: files,
      path: target,
    })
    expect(state.focusedPaneId).toBe(newPane)
    expect(Object.keys(state.panes)).toHaveLength(originalPaneCount + 1)

    state = workbenchReducer(state, {
      type: 'openLinkedFile',
      fromPaneId: files,
      path: at('docs/report.pdf'),
    })
    const documentPane = state.focusedPaneId!
    expect(state.apps[state.panes[documentPane].appId]).toMatchObject({
      kind: 'document',
      filePath: at('docs/report.pdf'),
    })
    expect(state.documents[at('docs/report.pdf')]).toBeUndefined()
  })
})
