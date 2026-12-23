import { describe, expect, it } from 'vitest'
import {
  createInitialState,
  isDocumentDirty,
  workbenchReducer,
} from '../src/client/ui/state/workbench'
import { collectPaneIds } from '../src/client/ui/state/layout'
import type { WorkbenchState } from '../src/shared/types'
import {
  clearFileTreeClipboard,
  consumeCutClipboard,
  getFileTreeClipboard,
  remapFileTreeClipboard,
  setFileTreeClipboard,
  subscribeFileTreeClipboard,
} from '../src/client/ui/state/fileClipboard'

const HOME = '/tmp/home'
const PROJECT = `${HOME}/project`
const ARCHIVE = `${HOME}/archive`

function paneOfKind(state: WorkbenchState, kind: string): string {
  const entry = Object.values(state.panes).find((pane) => state.apps[pane.appId]?.kind === kind)
  if (!entry) throw new Error(`missing pane kind ${kind}`)
  return entry.id
}

function activePages(state: WorkbenchState) {
  return state.pages.find((page) => page.id === state.activePageId)
}

function editorWithDirtyNote(root: string, note: string): WorkbenchState {
  const base = createInitialState(root)
  const editor = paneOfKind(base, 'editor')
  let state = workbenchReducer(base, { type: 'openFile', paneId: editor, path: note })
  state = workbenchReducer(state, { type: 'docLoaded', path: note, content: 'saved text' })
  state = workbenchReducer(state, { type: 'docChange', path: note, content: 'unsaved edits' })
  state = workbenchReducer(state, {
    type: 'updatePaneUi',
    paneId: editor,
    patch: {
      editorPath: note,
      editorAnchor: 4,
      editorHead: 9,
      editorScrollTop: 36,
    },
  })
  return state
}

describe('workbench reconciliation after file-tree mutations', () => {
  it('carries dirty editor buffers, preview paths, roots and view state across an ancestor move', () => {
    const note = `${PROJECT}/notes.md`
    const page = `${PROJECT}/page.html`
    const image = `${PROJECT}/pics/photo.png`
    let state = editorWithDirtyNote(PROJECT, note)
    const filesPane = paneOfKind(state, 'files')
    const editorPane = paneOfKind(state, 'editor')
    const terminalPane = paneOfKind(state, 'terminal')
    state = workbenchReducer(state, {
      type: 'updatePaneUi',
      paneId: filesPane,
      patch: { filesExpandedPaths: [`${PROJECT}/docs`, `${PROJECT}/docs/sub`] },
    })
    state = workbenchReducer(state, {
      type: 'setTerminalCwd',
      paneId: terminalPane,
      cwd: `${PROJECT}/docs`,
    })
    state = workbenchReducer(state, { type: 'openFileSmart', fromPaneId: filesPane, path: page })
    state = workbenchReducer(state, { type: 'openFileSmart', fromPaneId: filesPane, path: image })
    const before = state
    const beforePaneIds = collectPaneIds(activePages(state)!.layout).sort()

    const next = workbenchReducer(state, {
      type: 'applyFileMutation',
      moved: [{ from: PROJECT, to: ARCHIVE }],
    })

    // Open editors keep their dirty buffer under the new key, not by reloading disk.
    expect(next.documents[note]).toBeUndefined()
    expect(next.documents[`${ARCHIVE}/notes.md`]).toMatchObject({
      path: `${ARCHIVE}/notes.md`,
      name: 'notes.md',
      content: 'unsaved edits',
      savedContent: 'saved text',
      status: 'ready',
    })
    expect(isDocumentDirty(next.documents[`${ARCHIVE}/notes.md`])).toBe(true)
    const editor = next.apps[next.panes[editorPane].appId]
    expect(editor).toMatchObject({
      kind: 'editor',
      filePath: `${ARCHIVE}/notes.md`,
      directory: ARCHIVE,
    })
    expect(next.paneUi[editorPane]).toMatchObject({
      editorPath: `${ARCHIVE}/notes.md`,
      editorAnchor: 4,
      editorHead: 9,
      editorScrollTop: 36,
    })

    const apps = Object.values(next.apps)
    expect(apps.find((app) => app.kind === 'browser')).toMatchObject({
      htmlPath: `${ARCHIVE}/page.html`,
      directory: ARCHIVE,
    })
    expect(apps.find((app) => app.kind === 'image')).toMatchObject({
      filePath: `${ARCHIVE}/pics/photo.png`,
      directory: `${ARCHIVE}/pics`,
    })
    expect(apps.find((app) => app.kind === 'files')).toMatchObject({ fileRoot: ARCHIVE })
    expect(apps.find((app) => app.kind === 'terminal')).toMatchObject({ directory: ARCHIVE })
    expect(next.workspaceRoot).toBe(ARCHIVE)
    expect(next.paneUi[filesPane].filesExpandedPaths).toEqual([
      `${ARCHIVE}/docs`,
      `${ARCHIVE}/docs/sub`,
    ])
    expect(next.terminalCwds[terminalPane]).toBe(`${ARCHIVE}/docs`)
    expect(collectPaneIds(activePages(next)!.layout).sort()).toEqual(beforePaneIds)

    // Pure transition: the previous snapshot and the old directory keys remain untouched.
    expect(before.documents[note].content).toBe('unsaved edits')
    expect(before.apps[next.panes[editorPane].appId].filePath).toBe(note)
    expect(next.schemaVersion).toBe(before.schemaVersion)
  })

  it('renames the document name and editor path for a file-only rename', () => {
    const from = `${PROJECT}/notes.md`
    const to = `${PROJECT}/notes copy.md`
    let state = editorWithDirtyNote(PROJECT, from)
    const editorPane = paneOfKind(state, 'editor')
    state = workbenchReducer(state, {
      type: 'applyFileMutation',
      moved: [{ from, to }],
    })
    expect(state.documents[from]).toBeUndefined()
    expect(state.documents[to]).toMatchObject({
      name: 'notes copy.md',
      content: 'unsaved edits',
      savedContent: 'saved text',
    })
    expect(state.apps[state.panes[editorPane].appId]).toMatchObject({ filePath: to })
    expect(state.paneUi[editorPane].editorPath).toBe(to)
  })

  it('ignores an empty mutation without manufacturing a new state', () => {
    const state = createInitialState(HOME)
    expect(workbenchReducer(state, { type: 'applyFileMutation' })).toBe(state)
    expect(workbenchReducer(state, { type: 'applyFileMutation', removed: [] })).toBe(state)
  })

  it('closes views whose files or HTML previews were removed and removes their buffers', () => {
    const note = `${PROJECT}/notes.md`
    const page = `${PROJECT}/page.html`
    const image = `${PROJECT}/pics/photo.png`
    const pdf = `${PROJECT}/manual.pdf`
    let state = editorWithDirtyNote(HOME, note)
    const filesPane = paneOfKind(state, 'files')
    const terminalPane = paneOfKind(state, 'terminal')
    state = workbenchReducer(state, {
      type: 'setFilesRoot',
      paneId: filesPane,
      root: `${PROJECT}/sub`,
    })
    state = workbenchReducer(state, {
      type: 'updatePaneUi',
      paneId: filesPane,
      patch: { filesExpandedPaths: [`${PROJECT}/sub`, `${HOME}/keep`] },
    })
    state = workbenchReducer(state, { type: 'openFileSmart', fromPaneId: filesPane, path: page })
    state = workbenchReducer(state, { type: 'openFileSmart', fromPaneId: filesPane, path: image })
    state = workbenchReducer(state, { type: 'openFileSmart', fromPaneId: filesPane, path: pdf })
    expect(Object.values(state.apps).map((app) => app.kind).sort()).toEqual([
      'browser',
      'document',
      'editor',
      'files',
      'image',
      'terminal',
    ])
    const doomedPanes = new Set(
      Object.values(state.panes)
        .filter((pane) => ['browser', 'document', 'editor', 'image'].includes(state.apps[pane.appId].kind))
        .map((pane) => pane.id),
    )

    const next = workbenchReducer(state, {
      type: 'applyFileMutation',
      removed: [PROJECT],
    })
    expect(Object.values(next.apps).map((app) => app.kind).sort()).toEqual(['files', 'terminal'])
    expect(next.documents).toEqual({})
    expect(next.panes[filesPane]).toBeDefined()
    expect(next.panes[terminalPane]).toBeDefined()
    for (const paneId of doomedPanes) expect(next.panes[paneId]).toBeUndefined()
    expect(next.paneUi[filesPane]?.filesExpandedPaths).toEqual([`${HOME}/keep`])
    expect(Object.values(next.apps).find((app) => app.kind === 'files')).toMatchObject({
      fileRoot: HOME,
    })
    expect(next.workspaceRoot).toBe(HOME)
  })

  it('keeps an unrelated dirty editor open while closing a removed HTML preview', () => {
    const keep = `${HOME}/keep.md`
    const removed = `${PROJECT}/page.html`
    let state = createInitialState(HOME)
    const editorPane = paneOfKind(state, 'editor')
    const filesPane = paneOfKind(state, 'files')
    state = workbenchReducer(state, { type: 'openFile', paneId: editorPane, path: keep })
    state = workbenchReducer(state, { type: 'docLoaded', path: keep, content: 'keep this' })
    state = workbenchReducer(state, { type: 'docChange', path: keep, content: 'keep edits' })
    state = workbenchReducer(state, { type: 'openFileSmart', fromPaneId: filesPane, path: removed })
    const browserPane = Object.values(state.panes)
      .find((pane) => state.apps[pane.appId]?.kind === 'browser')!.id
    const next = workbenchReducer(state, { type: 'applyFileMutation', removed: [removed] })
    expect(next.apps[next.panes[editorPane].appId]).toMatchObject({ filePath: keep })
    expect(next.panes[browserPane]).toBeUndefined()
    expect(next.documents[keep]).toMatchObject({ content: 'keep edits', savedContent: 'keep this' })
    expect(next.documents[keep]?.status).toBe('ready')
  })
})

describe('runtime file-tree clipboard', () => {
  it('remaps an entry and its descendants after rename/move without changing the mode', () => {
    clearFileTreeClipboard()
    setFileTreeClipboard('copy', [`${PROJECT}/docs`])
    remapFileTreeClipboard(PROJECT, ARCHIVE)
    expect(getFileTreeClipboard()).toEqual({ mode: 'copy', paths: [`${ARCHIVE}/docs`] })
  })

  it('updates cut paths to their new parent and consumes only when requested', () => {
    clearFileTreeClipboard()
    setFileTreeClipboard('cut', [PROJECT, `${HOME}/other.txt`])
    remapFileTreeClipboard(PROJECT, ARCHIVE)
    expect(getFileTreeClipboard()).toEqual({
      mode: 'cut',
      paths: [ARCHIVE, `${HOME}/other.txt`],
    })
    consumeCutClipboard()
    expect(getFileTreeClipboard()).toBeNull()
  })

  it('notifies subscribers when a path is remapped or cleared, not on irrelevant moves', () => {
    clearFileTreeClipboard()
    setFileTreeClipboard('copy', [`${HOME}/keep.txt`])
    let notifications = 0
    const unsubscribe = subscribeFileTreeClipboard(() => {
      notifications++
    })
    remapFileTreeClipboard(PROJECT, ARCHIVE)
    expect(notifications).toBe(0)
    remapFileTreeClipboard(`${HOME}/keep.txt`, `${HOME}/moved.txt`)
    expect(notifications).toBe(1)
    expect(getFileTreeClipboard()).toEqual({ mode: 'copy', paths: [`${HOME}/moved.txt`] })
    clearFileTreeClipboard()
    expect(notifications).toBe(2)
    unsubscribe()
    clearFileTreeClipboard()
    expect(notifications).toBe(2)
  })
})
