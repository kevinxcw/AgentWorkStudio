import { describe, expect, it } from 'vitest'
import {
  createInitialState,
  fromPersistedState,
  isValidPersistedState,
  migratePersistedState,
  sessionWorkspaceLocation,
  toPersistedState,
  workbenchReducer,
} from '../src/client/ui/state/workbench'
import { activeTerminalTabOf, terminalTabsOf } from '../src/shared/terminalTabs'
import type { WorkbenchState } from '../src/shared/types'

const HOME = '/tmp/home'

function terminalPane(state: WorkbenchState, predicate: (tabId: string) => boolean = () => true): string {
  for (const [paneId, pane] of Object.entries(state.panes)) {
    const app = state.apps[pane.appId]
    if (app?.terminalTabs?.some((tab) => predicate(tab.id))) return paneId
  }
  throw new Error('missing terminal pane')
}

function paneOfKind(state: WorkbenchState, kind: 'terminal' | 'dsh-terminal'): string {
  for (const [paneId, pane] of Object.entries(state.panes)) {
    if (state.apps[pane.appId]?.kind === kind) return paneId
  }
  throw new Error(`missing ${kind} pane`)
}

function addTerminalWindow(state: WorkbenchState, directory = HOME): { state: WorkbenchState; paneId: string } {
  const page = state.pages.find((candidate) => candidate.id === state.activePageId) ?? state.pages[0]
  const before = new Set(Object.keys(state.panes))
  const next = workbenchReducer(state, {
    type: 'createWindow',
    spec: { kind: 'terminal', directory },
    targetPageId: page.id,
    activate: true,
  })
  const paneId = Object.keys(next.panes).find((id) => !before.has(id))
  if (!paneId) throw new Error('terminal window was not created')
  return { state: next, paneId }
}

function addLocalTabs(state: WorkbenchState, paneId: string, count: number): WorkbenchState {
  let next = state
  for (let index = 0; index < count; index++) {
    next = workbenchReducer(next, { type: 'newTerminalTab', paneId })
  }
  return next
}

describe('terminal page model', () => {
  it('seeds one stable page per existing terminal window and persists it', () => {
    const state = createInitialState(HOME)
    const paneId = terminalPane(state)
    const app = state.apps[state.panes[paneId].appId]
    expect(app.terminalTabs).toEqual([
      { id: paneId, kind: 'terminal', directory: HOME },
    ])
    expect(app.activeTerminalTabId).toBe(paneId)
    expect(app.kind).toBe('terminal')
    const snapshot = toPersistedState(state)
    expect(isValidPersistedState(snapshot)).toBe(true)
    expect(fromPersistedState(snapshot).apps[app.id].terminalTabs).toEqual(app.terminalTabs)
  })

  it('adds local tabs in the current directory and mirrors the active page into host fields', () => {
    let state = createInitialState(HOME)
    const paneId = terminalPane(state)
    const appId = state.panes[paneId].appId
    state = workbenchReducer(state, {
      type: 'setTerminalCwd',
      tabId: paneId,
      cwd: `${HOME}/deep`,
    })
    state = workbenchReducer(state, { type: 'newTerminalTab', paneId })
    const app = state.apps[appId]
    expect(app.terminalTabs?.map((tab) => tab.kind)).toEqual(['terminal', 'terminal'])
    const first = app.terminalTabs![0]
    const second = app.terminalTabs![1]
    expect(first.id).toBe(paneId)
    expect(second.id).not.toBe(paneId)
    expect(second.directory).toBe(`${HOME}/deep`)
    expect(app.activeTerminalTabId).toBe(second.id)
    expect(app.directory).toBe(`${HOME}/deep`)
    expect(state.terminalCwds[second.id]).toBe(`${HOME}/deep`)
    expect(state.focusedPaneId).toBe(paneId)
    expect(isValidPersistedState(toPersistedState(state))).toBe(true)
  })

  it('keeps DSH session ownership while adding a new terminal page without reusing old terminal ids', () => {
    let state = createInitialState(HOME)
    state = workbenchReducer(state, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-1',
      terminalId: 'terminal-1',
      title: 'Agent shell',
      directory: `${HOME}/project`,
    })
    const paneId = paneOfKind(state, 'dsh-terminal')
    const appId = state.panes[paneId].appId
    state = workbenchReducer(state, { type: 'newTerminalTab', paneId })
    const app = state.apps[appId]
    expect(app.terminalTabs).toHaveLength(2)
    expect(app.terminalTabs![0]).toMatchObject({
      id: paneId,
      kind: 'dsh-terminal',
      sessionId: 'session-1',
      dshTerminalId: 'terminal-1',
      title: 'Agent shell',
    })
    expect(app.terminalTabs![1]).toMatchObject({
      kind: 'dsh-terminal',
      sessionId: 'session-1',
      directory: `${HOME}/project`,
      title: 'DSH 终端',
    })
    expect(app.terminalTabs![1].dshTerminalId).toBeUndefined()
    expect(app.activeTerminalTabId).toBe(app.terminalTabs![1].id)
    expect(app.kind).toBe('dsh-terminal')
    expect(sessionWorkspaceLocation(state, 'session-1')).toMatchObject({
      paneId,
      appId,
      kind: 'dsh-terminal',
    })
    expect(isValidPersistedState(toPersistedState(state))).toBe(true)
  })

  it('switches between mixed terminal page kinds while keeping tab-local fields authoritative', () => {
    let state = createInitialState(HOME)
    const localPane = terminalPane(state)
    state = workbenchReducer(state, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-1',
      terminalId: 'terminal-1',
      title: 'Agent shell',
      directory: `${HOME}/project`,
    })
    const dshPane = paneOfKind(state, 'dsh-terminal')
    state = workbenchReducer(state, {
      type: 'mergeTerminalWindow',
      sourcePaneId: dshPane,
      targetPaneId: localPane,
    })
    const appId = state.panes[localPane].appId
    const app = state.apps[appId]
    expect(app.terminalTabs?.map((tab) => tab.kind)).toEqual(['terminal', 'dsh-terminal'])
    const dshTabId = app.terminalTabs![1].id
    expect(app.kind).toBe('terminal')
    expect(app.activeTerminalTabId).toBe(localPane)

    state = workbenchReducer(state, {
      type: 'setActiveTerminalTab',
      paneId: localPane,
      tabId: dshTabId,
    })
    const dshActive = state.apps[appId]
    expect(dshActive.kind).toBe('dsh-terminal')
    expect(dshActive.sessionId).toBe('session-1')
    expect(dshActive.directory).toBe(`${HOME}/project`)
    expect(dshActive.title).toBe('Agent shell')
    expect(dshActive.dshTerminalId).toBe('terminal-1')
    expect(dshActive.activeTerminalTabId).toBe(dshTabId)

    state = workbenchReducer(state, {
      type: 'setActiveTerminalTab',
      paneId: localPane,
      tabId: localPane,
    })
    const localActive = state.apps[appId]
    expect(localActive.kind).toBe('terminal')
    expect(localActive.sessionId).toBeUndefined()
    expect(localActive.directory).toBe(HOME)
    expect(activeTerminalTabOf(localActive)).toMatchObject({ id: localPane, kind: 'terminal' })
    expect(isValidPersistedState(toPersistedState(state))).toBe(true)
  })

  it('splits a tab into a new terminal window without changing its page identity', () => {
    let state = createInitialState(HOME)
    const paneId = terminalPane(state)
    const appId = state.panes[paneId].appId
    state = addLocalTabs(state, paneId, 2)
    state = workbenchReducer(state, {
      type: 'setTerminalCwd',
      tabId: paneId,
      cwd: `${HOME}/one`,
    })
    const tabs = state.apps[appId].terminalTabs!
    const activeId = state.apps[appId].activeTerminalTabId!
    const middle = tabs[1]
    const beforePanes = new Set(Object.keys(state.panes))
    state = workbenchReducer(state, { type: 'splitTerminalTab', paneId, tabId: middle.id })
    const newPaneId = Object.keys(state.panes).find((id) => !beforePanes.has(id))
    expect(newPaneId).toBeDefined()
    const source = state.apps[appId]
    expect(source.terminalTabs?.map((tab) => tab.id)).toEqual([tabs[0].id, tabs[2].id])
    expect(source.activeTerminalTabId).toBe(activeId)
    const split = state.apps[state.panes[newPaneId!].appId]
    expect(split.kind).toBe('terminal')
    expect(split.terminalTabs).toEqual([middle])
    expect(split.activeTerminalTabId).toBe(middle.id)
    expect(state.focusedPaneId).toBe(newPaneId)
    expect(state.terminalCwds[tabs[0].id]).toBe(`${HOME}/one`)
    expect(isValidPersistedState(toPersistedState(state))).toBe(true)
    const before = state
    expect(
      workbenchReducer(state, { type: 'splitTerminalTab', paneId: newPaneId!, tabId: middle.id }),
    ).toBe(before)
  })

  it('closes a tab, selects its neighbour, and removes the window with its final tab', () => {
    let state = createInitialState(HOME)
    const paneId = terminalPane(state)
    const appId = state.panes[paneId].appId
    state = addLocalTabs(state, paneId, 2)
    const tabs = state.apps[appId].terminalTabs!
    function expectClosed(before: WorkbenchState, after: WorkbenchState) {
      expect(after.apps[appId]).toBeUndefined()
      expect(after.panes[paneId]).toBeUndefined()
      expect(terminalTabsOf(before.apps[appId]).every((tab) => after.terminalCwds[tab.id] === undefined)).toBe(true)
    }
    const beforeActive = state.apps[appId].activeTerminalTabId!
    state = workbenchReducer(state, { type: 'closeTerminalTab', paneId, tabId: beforeActive })
    expect(state.apps[appId].terminalTabs?.map((tab) => tab.id)).toEqual([tabs[0].id, tabs[1].id])
    expect(state.apps[appId].activeTerminalTabId).toBe(tabs[1].id)
    expect(state.panes[paneId]).toBeDefined()
    expect(state.terminalCwds[beforeActive]).toBeUndefined()
    state = workbenchReducer(state, { type: 'closeTerminalTab', paneId, tabId: tabs[1].id })
    expect(state.apps[appId]?.terminalTabs?.map((tab) => tab.id)).toEqual([tabs[0].id])
    expect(state.terminalCwds[tabs[1].id]).toBeUndefined()
    const beforeFinal = state
    state = workbenchReducer(state, { type: 'closeTerminalTab', paneId, tabId: tabs[0].id })
    expectClosed(beforeFinal, state)
  })

  it('reorders, moves, and merges tabs in place while preserving stable ids and backend fields', () => {
    let state = createInitialState(HOME)
    const firstPane = terminalPane(state)
    const firstApp = state.panes[firstPane].appId
    state = addLocalTabs(state, firstPane, 2)
    const firstTabs = state.apps[firstApp].terminalTabs!
    const movedId = firstTabs[0].id
    state = workbenchReducer(state, {
      type: 'moveTerminalTab',
      fromPaneId: firstPane,
      tabId: movedId,
      toPaneId: firstPane,
      toIndex: 3,
    })
    expect(state.apps[firstApp].terminalTabs?.map((tab) => tab.id)).toEqual([
      firstTabs[1].id,
      firstTabs[2].id,
      firstTabs[0].id,
    ])

    const second = addTerminalWindow(state, `${HOME}/second`)
    state = second.state
    const secondPane = second.paneId
    const secondApp = state.panes[secondPane].appId
    state = addLocalTabs(state, secondPane, 1)
    const secondTabsBefore = state.apps[secondApp].terminalTabs!
    state = workbenchReducer(state, {
      type: 'moveTerminalTab',
      fromPaneId: firstPane,
      tabId: movedId,
      toPaneId: secondPane,
      toIndex: 1,
    })
    expect(state.panes[firstPane]).toBeDefined()
    expect(state.apps[firstApp].terminalTabs?.map((tab) => tab.id)).toEqual([
      firstTabs[1].id,
      firstTabs[2].id,
    ])
    expect(state.apps[secondApp].terminalTabs?.map((tab) => tab.id)).toEqual([
      secondTabsBefore[0].id,
      movedId,
      secondTabsBefore[1].id,
    ])
    expect(state.apps[secondApp].activeTerminalTabId).toBe(movedId)
    expect(state.focusedPaneId).toBe(secondPane)

    // A window with one page disappears when that page moves; its target owns
    // the same page object unchanged.
    const single = addTerminalWindow(state, `${HOME}/single`)
    state = single.state
    const singlePane = single.paneId
    const singleTabId = terminalTabsOf(state.apps[state.panes[singlePane].appId], singlePane)[0].id
    state = workbenchReducer(state, {
      type: 'moveTerminalTab',
      fromPaneId: singlePane,
      tabId: singleTabId,
      toPaneId: secondPane,
    })
    expect(state.panes[singlePane]).toBeUndefined()
    expect(state.apps[secondApp].terminalTabs?.map((tab) => tab.id)).toContain(singleTabId)
    expect(state.pages[0].layout).not.toBeNull()
    expect(isValidPersistedState(toPersistedState(state))).toBe(true)
  })

  it('merges whole terminal windows by appending source pages and removing only the source tile', () => {
    let state = createInitialState(HOME)
    const targetPane = terminalPane(state)
    state = addLocalTabs(state, targetPane, 1)
    const targetAppId = state.panes[targetPane].appId
    const targetPagesBefore = state.apps[targetAppId].terminalTabs!.map((tab) => tab.id)
    const targetActiveBefore = state.apps[targetAppId].activeTerminalTabId

    state = workbenchReducer(state, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-1',
      terminalId: 'terminal-1',
      title: 'Agent shell',
      directory: `${HOME}/project`,
    })
    const dshPane = paneOfKind(state, 'dsh-terminal')
    const dshAppId = state.panes[dshPane].appId
    const dshPagesBefore = state.apps[dshAppId].terminalTabs!.map((tab) => tab.id)
    state = workbenchReducer(state, {
      type: 'mergeTerminalWindow',
      sourcePaneId: dshPane,
      targetPaneId: targetPane,
    })
    expect(state.panes[dshPane]).toBeUndefined()
    expect(state.apps[dshAppId]).toBeUndefined()
    expect(state.apps[targetAppId].terminalTabs?.map((tab) => tab.id)).toEqual([
      ...targetPagesBefore,
      ...dshPagesBefore,
    ])
    expect(state.apps[targetAppId].activeTerminalTabId).toBe(targetActiveBefore)
    expect(state.focusedPaneId).toBe(targetPane)
    expect(state.activePageId).toBe(state.pages[0].id)
    expect(isValidPersistedState(toPersistedState(state))).toBe(true)
    const before = state
    expect(
      workbenchReducer(state, {
        type: 'mergeTerminalWindow',
        sourcePaneId: targetPane,
        targetPaneId: targetPane,
      }),
    ).toBe(before)
  })

  it('migrates schema 12 terminal windows to one page keyed by the existing pane id', () => {
    let state = createInitialState(HOME)
    const paneId = terminalPane(state)
    const localAppId = state.panes[paneId].appId
    state = workbenchReducer(state, {
      type: 'openDshTerminalWindow',
      sessionId: 'session-1',
      terminalId: 'terminal-1',
      title: 'Agent shell',
      directory: `${HOME}/project`,
    })
    const dshPane = paneOfKind(state, 'dsh-terminal')
    const dshAppId = state.panes[dshPane].appId
    const legacy = JSON.parse(JSON.stringify(toPersistedState(state))) as Record<string, any>
    legacy.schemaVersion = 12
    for (const app of Object.values(legacy.apps) as Array<Record<string, any>>) {
      delete app.terminalTabs
      delete app.activeTerminalTabId
    }
    expect(isValidPersistedState(legacy)).toBe(false)
    const migrated = migratePersistedState(legacy)
    expect(migrated?.schemaVersion).toBe(13)
    expect(migrated?.apps[localAppId].terminalTabs).toEqual([
      { id: paneId, kind: 'terminal', directory: HOME },
    ])
    expect(migrated?.apps[localAppId].activeTerminalTabId).toBe(paneId)
    expect(migrated?.apps[dshAppId].terminalTabs).toEqual([
      {
        id: dshPane,
        kind: 'dsh-terminal',
        sessionId: 'session-1',
        dshTerminalId: 'terminal-1',
        title: 'Agent shell',
        directory: `${HOME}/project`,
      },
    ])
    expect(isValidPersistedState(migrated)).toBe(true)
    expect(
      isValidPersistedState({
        ...toPersistedState(state),
        apps: {
          ...toPersistedState(state).apps,
          [localAppId]: { ...toPersistedState(state).apps[localAppId], activeTerminalTabId: 'missing' },
        },
      }),
    ).toBe(false)
  })
})
