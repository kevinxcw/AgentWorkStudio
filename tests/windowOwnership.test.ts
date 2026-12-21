import { describe, expect, it } from 'vitest'
import type { WorkPage } from '../src/shared/types'
import {
  createInitialState,
  fromPersistedState,
  isValidPersistedState,
  migratePersistedState,
  sessionWorkspaceLocation,
  toPersistedState,
  workbenchReducer,
} from '../src/client/ui/state/workbench'
import { workspaceLabel } from '../src/client/ui/state/windowPresentation'
import { collectPaneIds } from '../src/client/ui/state/layout'

const HOME = '/tmp/home'

function paneOfApp(state: ReturnType<typeof createInitialState>, predicate: (app: any) => boolean): string {
  const paneId = Object.keys(state.panes).find((id) => {
    const pane = state.panes[id]
    return pane ? predicate(state.apps[pane.appId]) : false
  })
  if (!paneId) throw new Error('expected pane is missing')
  return paneId
}

function panesInPage(_state: ReturnType<typeof createInitialState>, page: WorkPage): string[] {
  return collectPaneIds(page.layout)
}

function sessionInBackground(): {
  state: ReturnType<typeof createInitialState>
  pageA: WorkPage
  pageB: WorkPage
  sessionPane: string
} {
  let state = createInitialState(HOME)
  state = workbenchReducer(state, {
    type: 'openSessionWindow',
    sessionId: 'session-agent',
    title: 'Agent',
  })
  const pageA = state.pages[0]
  const sessionPane = paneOfApp(state, (app) => app.kind === 'session' && app.sessionId === 'session-agent')
  state = workbenchReducer(state, { type: 'addPage' })
  return { state, pageA, pageB: state.pages[1], sessionPane }
}

function terminalPanes(
  state: ReturnType<typeof createInitialState>,
  terminalId: string,
): string[] {
  return Object.keys(state.panes).filter((paneId) => {
    const pane = state.panes[paneId]
    const app = pane ? state.apps[pane.appId] : undefined
    return app?.kind === 'dsh-terminal' && app.dshTerminalId === terminalId
  })
}

describe('durable workspace numbers', () => {
  it('assigns monotonic never-reused numbers and preserves them across restore', () => {
    let state = createInitialState(HOME)
    expect(state.pages[0]).toMatchObject({ workspaceNo: 1, name: '主页' })
    expect(state.nextWorkspaceNo).toBe(2)

    state = workbenchReducer(state, { type: 'addPage' })
    state = workbenchReducer(state, { type: 'addPage' })
    const second = state.pages[1]
    const third = state.pages[2]
    expect([second.workspaceNo, third.workspaceNo]).toEqual([2, 3])
    expect(state.nextWorkspaceNo).toBe(4)

    state = workbenchReducer(state, { type: 'renamePage', pageId: second.id, name: '资料' })
    expect(state.pages[1]).toMatchObject({ workspaceNo: 2, name: '资料' })
    expect(workspaceLabel(state.pages[1])).toBe('#2 资料')

    state = workbenchReducer(state, { type: 'deletePage', pageId: third.id })
    state = workbenchReducer(state, { type: 'addPage' })
    expect(state.pages[state.pages.length - 1].workspaceNo).toBe(4)
    expect(state.nextWorkspaceNo).toBe(5)

    state = workbenchReducer(state, { type: 'addPage' })
    expect(state.pages[state.pages.length - 1].workspaceNo).toBe(5)
    const restored = fromPersistedState(
      JSON.parse(JSON.stringify(toPersistedState(state))) as ReturnType<typeof toPersistedState>,
    )
    expect(restored.pages.map((page) => page.workspaceNo)).toEqual([1, 2, 4, 5])
    expect(restored.nextWorkspaceNo).toBe(6)
    expect(restored.activePageId).toBe(state.activePageId)
    expect(isValidPersistedState(toPersistedState(restored))).toBe(true)

    const files = paneOfApp(restored, (app) => app.kind === 'files')
    const sourcePageId = sessionWorkspaceLocation(restored, 'nonexistent')?.pageId
    expect(sourcePageId).toBeUndefined()
    const moved = workbenchReducer(restored, {
      type: 'movePaneToNewWorkspace',
      paneId: files,
      name: '移出窗口',
    })
    expect(moved.pages[moved.pages.length - 1].workspaceNo).toBe(6)
    expect(moved.nextWorkspaceNo).toBe(7)
    expect(moved.panes[files]).toBeDefined()
    expect(moved.activePageId).toBe(moved.pages[moved.pages.length - 1].id)
  })

  it('migrates schema 10 (and older shapes without numbers) without moving windows', () => {
    let current = createInitialState(HOME)
    current = workbenchReducer(current, { type: 'addPage' })
    const persisted = toPersistedState(current)
    for (const version of [7, 8, 9, 10]) {
      const legacy: Record<string, any> = JSON.parse(JSON.stringify(persisted))
      legacy.schemaVersion = version
      delete legacy.nextWorkspaceNo
      for (const page of legacy.pages) delete page.workspaceNo
      const migrated = migratePersistedState(legacy)
      expect(migrated?.schemaVersion).toBe(11)
      expect(migrated?.pages.map((page) => page.workspaceNo)).toEqual([1, 2])
      expect(migrated?.nextWorkspaceNo).toBe(3)
      expect(migrated?.pages.map((page) => ({ id: page.id, name: page.name, layout: page.layout })))
        .toEqual(persisted.pages.map((page) => ({ id: page.id, name: page.name, layout: page.layout })))
      expect(migrated?.apps).toEqual(persisted.apps)
      expect(migrated?.panes).toEqual(persisted.panes)
      expect(isValidPersistedState(migrated)).toBe(true)
    }
  })

  it('rejects missing, duplicate, non-integer or reused-next workspace numbers', () => {
    let state = createInitialState(HOME)
    state = workbenchReducer(state, { type: 'addPage' })
    const snapshot = toPersistedState(state)
    expect(isValidPersistedState(snapshot)).toBe(true)
    expect(isValidPersistedState({ ...snapshot, nextWorkspaceNo: 2 })).toBe(false)
    expect(isValidPersistedState({ ...snapshot, nextWorkspaceNo: 2.5 })).toBe(false)
    expect(isValidPersistedState({ ...snapshot, nextWorkspaceNo: 0 })).toBe(false)
    expect(isValidPersistedState({
      ...snapshot,
      pages: snapshot.pages.map((page) => ({ ...page, workspaceNo: 1 })),
    })).toBe(false)
    expect(isValidPersistedState({
      ...snapshot,
      pages: snapshot.pages.map((page, index) => ({ ...page, workspaceNo: index === 0 ? 0 : page.workspaceNo })),
    })).toBe(false)
    const missing = JSON.parse(JSON.stringify(snapshot)) as Record<string, any>
    delete missing.nextWorkspaceNo
    delete missing.pages[0].workspaceNo
    expect(isValidPersistedState(missing)).toBe(false)
  })
})

describe('window ownership routing', () => {
  it('creates an automatic Agent terminal in its Session workspace without switching or focusing', () => {
    const { state: initial, pageA, pageB, sessionPane } = sessionInBackground()
    expect(sessionWorkspaceLocation(initial, 'session-agent')).toMatchObject({
      pageId: pageA.id,
      workspaceNo: 1,
      paneId: sessionPane,
      kind: 'session',
    })
    const beforeA = panesInPage(initial, pageA).length
    const beforeB = panesInPage(initial, pageB).length
    const action = {
      type: 'openDshTerminalWindow' as const,
      sessionId: 'session-agent',
      terminalId: 'agent-1',
      title: 'Agent shell',
      activate: false,
    }

    const state = workbenchReducer(initial, action)
    expect(state.activePageId).toBe(pageB.id)
    expect(state.focusedPaneId).toBe(initial.focusedPaneId)
    expect(state.pages.find((page) => page.id === pageB.id)?.layout).toBeNull()
    expect(panesInPage(state, state.pages[0])).toHaveLength(beforeA + 1)
    expect(panesInPage(state, state.pages[1])).toHaveLength(beforeB)
    const [terminalPane] = terminalPanes(state, 'agent-1')
    expect(panesInPage(state, state.pages[0])).toContain(terminalPane)
    expect(state.panes[terminalPane] && state.apps[state.panes[terminalPane].appId]).toMatchObject({
      kind: 'dsh-terminal',
      sessionId: 'session-agent',
      title: 'Agent shell',
    })
    expect(sessionWorkspaceLocation(state, 'session-agent')).toMatchObject({
      pageId: pageA.id,
      workspaceNo: 1,
      paneId: sessionPane,
      kind: 'session',
    })

    // Duplicate official/roster notifications are inert while the user keeps
    // browsing the other workspace.
    expect(workbenchReducer(state, action)).toBe(state)

    // Explicit selection of that existing terminal still reveals and focuses it.
    const explicit = workbenchReducer(state, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-agent',
      terminalId: 'agent-1',
    })
    expect(explicit.activePageId).toBe(pageA.id)
    expect(explicit.focusedPaneId).toBe(terminalPane)
    expect(Object.keys(explicit.apps).length).toBe(Object.keys(state.apps).length)
  })

  it('follows a Session when it moves and keeps an Agent terminal dropped elsewhere in place', () => {
    let { state, pageA, pageB, sessionPane } = sessionInBackground()
    state = workbenchReducer(state, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-agent',
      terminalId: 'agent-1',
      activate: false,
    })
    const [firstTerminal] = terminalPanes(state, 'agent-1')
    expect(panesInPage(state, state.pages[0])).toContain(firstTerminal)

    // The user drags the terminal into a newly created third workspace.
    state = workbenchReducer(state, { type: 'movePaneToNewWorkspace', paneId: firstTerminal })
    const third = state.pages[2]
    expect(third.workspaceNo).toBe(3)
    expect(state.activePageId).toBe(third.id)
    expect(state.focusedPaneId).toBe(firstTerminal)
    expect(sessionWorkspaceLocation(state, 'session-agent')).toMatchObject({
      pageId: pageA.id,
      workspaceNo: 1,
      kind: 'session',
    })

    // The existing identity is not cloned into workspace #1 and the explicit
    // reveal goes to where the user actually dropped it (#3).
    expect(workbenchReducer(state, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-agent',
      terminalId: 'agent-1',
      activate: false,
    })).toBe(state)
    const reveal = workbenchReducer(state, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-agent',
      terminalId: 'agent-1',
    })
    expect(reveal.activePageId).toBe(third.id)
    expect(reveal.focusedPaneId).toBe(firstTerminal)

    // A different Agent terminal follows the Session window, not the old terminal.
    const next = workbenchReducer(state, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-agent',
      terminalId: 'agent-2',
      activate: false,
    })
    const second = terminalPanes(next, 'agent-2')[0]
    expect(panesInPage(next, next.pages[0])).toContain(second)
    expect(panesInPage(next, third)).not.toContain(second)
    expect(next.activePageId).toBe(third.id)
    expect(next.focusedPaneId).toBe(firstTerminal)

    // Moving the Session window itself changes ownership for future terminals.
    const moved = workbenchReducer(next, {
      type: 'movePane',
      paneId: sessionPane,
      targetPageId: pageB.id,
      targetPaneId: null,
      zone: 'fill',
    })
    expect(moved.activePageId).toBe(pageB.id)
    expect(sessionWorkspaceLocation(moved, 'session-agent')).toMatchObject({
      pageId: pageB.id,
      workspaceNo: 2,
      paneId: sessionPane,
    })
    const afterMove = workbenchReducer(moved, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-agent',
      terminalId: 'agent-3',
      activate: false,
    })
    expect(terminalPanes(afterMove, 'agent-3')).toHaveLength(1)
    expect(panesInPage(afterMove, afterMove.pages[1])).toContain(terminalPanes(afterMove, 'agent-3')[0])
    expect(panesInPage(afterMove, afterMove.pages[0])).not.toContain(terminalPanes(afterMove, 'agent-3')[0])
  })

  it('uses the surviving terminal workspace when the Session window was closed', () => {
    let { state, pageA, pageB, sessionPane } = sessionInBackground()
    state = workbenchReducer(state, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-agent',
      terminalId: 'agent-1',
      activate: false,
    })
    const [terminal] = terminalPanes(state, 'agent-1')
    state = workbenchReducer(state, { type: 'closePane', paneId: sessionPane })
    expect(sessionWorkspaceLocation(state, 'session-agent')).toMatchObject({
      pageId: pageA.id,
      workspaceNo: 1,
      paneId: terminal,
      kind: 'dsh-terminal',
    })
    const next = workbenchReducer(state, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-agent',
      terminalId: 'agent-2',
      activate: false,
    })
    expect(next.activePageId).toBe(pageB.id)
    expect(next.focusedPaneId).toBe(state.focusedPaneId)
    expect(panesInPage(next, next.pages[0])).toContain(terminalPanes(next, 'agent-2')[0])

    // With no Session or related terminal window at all, background work is
    // not silently placed into the active workspace.
    let orphan = next
    for (const paneId of Object.keys(orphan.panes)) {
      const pane = orphan.panes[paneId]
      const app = pane ? orphan.apps[pane.appId] : undefined
      if (app?.kind === 'dsh-terminal' && app.sessionId === 'session-agent') {
        orphan = workbenchReducer(orphan, { type: 'closePane', paneId })
      }
    }
    expect(sessionWorkspaceLocation(orphan, 'session-agent')).toBeUndefined()
    expect(workbenchReducer(orphan, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-agent',
      terminalId: 'agent-3',
      activate: false,
    })).toBe(orphan)
  })

  it('keeps restored ownership and places the next Agent terminal in the original numbered workspace', () => {
    const { state: initial, pageA, pageB, sessionPane } = sessionInBackground()
    let state = workbenchReducer(initial, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-agent',
      terminalId: 'agent-1',
      activate: false,
    })
    const restored = fromPersistedState(
      JSON.parse(JSON.stringify(toPersistedState(state))) as ReturnType<typeof toPersistedState>,
    )
    expect(restored.activePageId).toBe(pageB.id)
    expect(restored.pages.map((page) => page.workspaceNo)).toEqual([1, 2])
    expect(sessionWorkspaceLocation(restored, 'session-agent')).toMatchObject({
      pageId: pageA.id,
      workspaceNo: 1,
      paneId: sessionPane,
    })
    const next = workbenchReducer(restored, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-agent',
      terminalId: 'agent-restored',
      activate: false,
    })
    expect(terminalPanes(next, 'agent-restored')).toHaveLength(1)
    expect(panesInPage(next, next.pages[0])).toContain(terminalPanes(next, 'agent-restored')[0])
    expect(next.activePageId).toBe(restored.activePageId)
    expect(next.focusedPaneId).toBe(restored.focusedPaneId)
  })
})

describe('explicit creation targets', () => {
  it('honors a captured dialog workspace, with activation controlled separately', () => {
    const { state: initial, pageA, pageB } = sessionInBackground()
    expect(initial.activePageId).toBe(pageB.id)
    const beforeFocus = initial.focusedPaneId
    const background = workbenchReducer(initial, {
      type: 'createWindow',
      spec: { kind: 'files', fileRoot: '/tmp/data', showHidden: false },
      targetPageId: pageA.id,
      activate: false,
    })
    expect(background.activePageId).toBe(pageB.id)
    expect(background.focusedPaneId).toBe(beforeFocus)
    expect(background.pages.find((page) => page.id === pageB.id)?.layout).toBeNull()
    expect(panesInPage(background, background.pages[0])).toHaveLength(
      panesInPage(initial, initial.pages[0]).length + 1,
    )

    const explicit = workbenchReducer(initial, {
      type: 'createWindow',
      spec: { kind: 'files', fileRoot: '/tmp/data', showHidden: false },
      targetPageId: pageA.id,
    })
    expect(explicit.activePageId).toBe(pageA.id)
    expect(explicit.focusedPaneId).not.toBeNull()
    expect(panesInPage(explicit, explicit.pages[0])).toContain(explicit.focusedPaneId)
  })

  it('infers a background target from a pane placement and never silently falls back for an invalid target', () => {
    const { state: initial, pageA, pageB, sessionPane } = sessionInBackground()
    const inferred = workbenchReducer(initial, {
      type: 'createWindow',
      spec: { kind: 'editor', directory: '/tmp/data' },
      placement: { targetPaneId: sessionPane, zone: 'right' },
    })
    expect(inferred.activePageId).toBe(pageA.id)
    expect(panesInPage(inferred, inferred.pages[0])).toHaveLength(
      panesInPage(initial, initial.pages[0]).length + 1,
    )
    expect(inferred.pages[1].layout).toBeNull()

    expect(workbenchReducer(initial, {
      type: 'createWindow',
      spec: { kind: 'files', fileRoot: '/tmp/data', showHidden: false },
      targetPageId: 'deleted-workspace',
    })).toBe(initial)
    expect(workbenchReducer(initial, {
      type: 'createWindow',
      spec: { kind: 'files', fileRoot: '/tmp/data', showHidden: false },
      placement: { targetPaneId: 'deleted-pane', zone: 'right' },
    })).toBe(initial)
    expect(initial.pages.find((page) => page.id === pageB.id)?.workspaceNo).toBe(2)
  })
})
