import { afterEach, describe, expect, it, vi } from 'vitest'
import { PANEL_KEY } from '../src/client/constants'
import { workbenchApi } from '../src/client/api'
import { WorkbenchController } from '../src/client/workbenchController'
import { createInitialState, toPersistedState } from '../src/client/ui/state/workbench'
import { collectPaneIds } from '../src/client/ui/state/layout'
import {
  clearLocalTerminalRuntimes,
  getLocalTerminalRuntime,
} from '../src/client/ui/runtime/localTerminalRuntime'

function makeHarness(
  activePanelId: string | null = null,
  slotEntries: Record<string, any[]> = {},
) {
  let active = activePanelId
  const selected: (string | null)[] = []
  const releases: Array<() => void> = []
  let mainId: string | null = 'session-a'
  const rows = new Map<string, any>([
    ['session-a', { displayTitle: 'Session A', running: false }],
  ])
  const listListeners = new Set<() => void>()
  const snapshot = () => {
    const ids = [...rows.keys()]
    return {
      ids,
      byId: Object.fromEntries(ids.map((id) => [
        id,
        {
          ...rows.get(id),
          retainedBy: mainId === id ? { mainView: 1 } : {},
        },
      ])),
    }
  }
  const publish = () => {
    for (const listener of [...listListeners]) listener()
  }
  const setMain = (id: string | null) => {
    if (id && !rows.has(id)) rows.set(id, { displayTitle: `Session ${id}`, running: false })
    mainId = id
    publish()
  }
  const sessions = {
    list: {
      getSnapshot: snapshot,
      subscribe: (listener: () => void) => {
        listListeners.add(listener)
        return () => listListeners.delete(listener)
      },
    },
    retain: vi.fn(() => {
      const release = vi.fn()
      releases.push(release)
      return { release }
    }),
  }
  const workspaces = {
    create: vi.fn(async (input: { path: string }) => ({
      workspaceId: 'workspace-new',
      path: input.path,
      title: input.path,
      sessionIds: [],
    })),
  }
  const uiWorkspace = {
    openSession: vi.fn((target: any) => {
      const id = typeof target === 'string' ? target : target?.childSessionId
      active = null
      selected.push(null)
      setMain(id)
    }),
    clearMain: vi.fn(() => {
      active = null
      selected.push(null)
      setMain(null)
    }),
    connectWorkspace: vi.fn(async () => 'session-new'),
    pickDirectory: vi.fn(async () => '/tmp/data'),
  }
  const ctx = {
    layout: {
      panelInfo: { getSnapshot: () => ({ activePanelId: active }) },
      selectPanel: vi.fn((panel: string | null) => {
        active = panel
        selected.push(panel)
      }),
    },
    slots: {
      entries: (slot: string) => slotEntries[slot] ?? [],
      entriesOfSlot: (slot: string) => slotEntries[slot] ?? [],
      subscribe: () => () => undefined,
    },
    sessions,
    workspaces,
    uiWorkspace,
  }
  return {
    ctx,
    sessions,
    workspaces,
    uiWorkspace,
    selected,
    releases,
    setMain,
    active: () => active,
    main: () => mainId,
  }
}

async function bootedController(
  activePanelId: string | null,
  modeEnabled: boolean,
  slotEntries: Record<string, any[]> = {},
) {
  const harness = makeHarness(activePanelId, slotEntries)
  const initial = { ...createInitialState('/tmp/home'), modeEnabled }
  vi.spyOn(workbenchApi, 'bootstrap').mockResolvedValue({
    root: '/tmp/home',
    home: '/tmp/home',
    state: toPersistedState(initial),
  })
  vi.spyOn(workbenchApi, 'saveState').mockResolvedValue({ saved: true })
  const controller = new WorkbenchController(harness.ctx)
  controller.start()
  await vi.waitFor(() => expect(controller.getSnapshot().booting).toBe(false))
  return { ...harness, controller }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('WorkbenchController', () => {
  it('boots a saved enabled mode by selecting the workbench main entry', async () => {
    const booted = await bootedController(null, true)
    expect(booted.active()).toBe(PANEL_KEY)
    expect(booted.controller.getSnapshot().state?.modeEnabled).toBe(true)
    booted.controller.dispose()
  })

  it('turns on from a native Session, retains it, and restores native navigation when off', async () => {
    const booted = await bootedController(null, false)
    booted.controller.setModeEnabled(true)
    expect(booted.active()).toBe(PANEL_KEY)
    let state = booted.controller.getSnapshot().state!
    const sessionApp = Object.values(state.apps).find((app) => app.kind === 'session')
    expect(sessionApp).toMatchObject({ sessionId: 'session-a', title: 'Session A' })
    expect(booted.controller.getSessionReference(sessionApp!.id)).toBeDefined()
    expect(booted.sessions.retain).toHaveBeenCalledWith('session-a', {
      source: 'agentWorkStudio',
      facets: { conversation: true },
    })

    booted.controller.setModeEnabled(false)
    expect(booted.active()).toBeNull()
    expect(booted.controller.getSnapshot().state?.modeEnabled).toBe(false)
    expect(booted.controller.getSessionReference(sessionApp!.id)).toBeDefined()

    booted.controller.setModeEnabled(true)
    state = booted.controller.getSnapshot().state!
    expect(Object.values(state.apps).filter((app) => app.kind === 'session')).toHaveLength(1)
    expect(booted.active()).toBe(PANEL_KEY)
    booted.controller.dispose()
    expect(booted.releases[0]).toHaveBeenCalled()
  })

  it('focuses an already-open Session and native page without adding duplicates', async () => {
    const booted = await bootedController(null, true)
    booted.controller.openSessionFromMain('session-a')
    booted.controller.openSessionFromMain('session-a')
    booted.controller.openNativeFromMain('plugins')
    booted.controller.openNativeFromMain('plugins')
    const state = booted.controller.getSnapshot().state!
    expect(state.pages).toHaveLength(1)
    expect(Object.values(state.apps).filter((app) => app.kind === 'session')).toHaveLength(1)
    expect(Object.values(state.apps).filter((app) => app.kind === 'dsh-page')).toHaveLength(1)
    expect(state.pages[0].name).toBe('主页')
    expect(Object.keys(state.apps).length).toBeGreaterThan(4)

    booted.controller.dispatch({ type: 'addPage' })
    const blankId = booted.controller.getSnapshot().state!.activePageId
    booted.controller.openSessionFromMain('session-a')
    const focused = booted.controller.getSnapshot().state!
    expect(focused.pages).toHaveLength(2)
    expect(focused.activePageId).toBe(focused.pages[0].id)
    expect(focused.pages.find((page) => page.id === blankId)?.layout).toBeNull()
    expect(Object.values(focused.apps).filter((app) => app.kind === 'session')).toHaveLength(1)
    booted.controller.dispose()
  })

  it('retains subagent child Sessions through their parent-and-mode address', async () => {
    const booted = await bootedController(null, true)
    booted.controller.dispatch({
      type: 'openSessionWindow',
      sessionId: 'child-session',
      title: 'Child',
      parentSessionId: 'parent-session',
      mode: 'continuable',
    })
    expect(booted.sessions.retain).toHaveBeenCalledWith(
      {
        parentSessionId: 'parent-session',
        childSessionId: 'child-session',
        mode: 'continuable',
      },
      { source: 'agentWorkStudio', facets: { conversation: true } },
    )
    const state = booted.controller.getSnapshot().state!
    const app = Object.values(state.apps).find((candidate) => candidate.sessionId === 'child-session')!
    expect(booted.controller.getSessionReference(app.id)).toBeDefined()
    booted.controller.dispose()
  })

  it('leaves a DSH-native new-session selection for the bridge instead of forcing the old window back', async () => {
    const booted = await bootedController(null, true)
    await vi.waitFor(() => expect(booted.main()).toBeNull())
    booted.controller.openSessionFromMain('session-a')
    await vi.waitFor(() => expect(booted.main()).toBe('session-a'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    const selectedBeforeNative = booted.selected.length

    // DSH rc.5 creates the blank through the Host asynchronously, then retains
    // and reveals it as mainView. The React bridge observes this main selection
    // and opens a window only after React renders the Conversation entry.
    const created = 'session-native-new'
    booted.setMain(created)
    await Promise.resolve()
    await Promise.resolve()

    expect(booted.main()).toBe(created)
    expect(booted.selected.slice(selectedBeforeNative)).not.toContain(PANEL_KEY)
    expect(Object.values(booted.controller.getSnapshot().state!.apps)
      .some((app) => app.kind === 'session' && app.sessionId === created)).toBe(false)

    booted.controller.openSessionFromMain(created)
    const state = booted.controller.getSnapshot().state!
    const createdApp = Object.values(state.apps)
      .find((app) => app.kind === 'session' && app.sessionId === created)
    expect(createdApp).toMatchObject({ title: 'Session session-native-new' })
    const createdPane = Object.values(state.panes).find((pane) => pane.appId === createdApp!.id)
    expect(state.focusedPaneId).toBe(createdPane?.id)
    expect(booted.controller.getSessionReference(createdApp!.id)).toBeDefined()
    expect(booted.main()).toBe(created)
    expect(booted.active()).toBe(PANEL_KEY)
    booted.controller.dispose()
  })

  it('creates a DSH-native blank Session through workspace membership and picks directories on request', async () => {
    const booted = await bootedController(null, true)
    expect(await booted.controller.pickDirectory()).toBe('/tmp/data')
    expect(booted.uiWorkspace.pickDirectory).toHaveBeenCalled()
    const sessionId = await booted.controller.createNativeSession('/tmp/data')
    expect(sessionId).toBe('session-new')
    expect(booted.workspaces.create).toHaveBeenCalledWith({ path: '/tmp/data' })
    expect(booted.uiWorkspace.connectWorkspace).toHaveBeenCalledWith('workspace-new')
    // DSH 0.4 can have several Workspaces over one directory. An explicit
    // chooser selection reuses its id instead of resolving by folder again.
    expect(await booted.controller.createNativeSession('/tmp/data', 'workspace-same-folder')).toBe('session-new')
    expect(booted.workspaces.create).toHaveBeenCalledTimes(1)
    expect(booted.uiWorkspace.connectWorkspace).toHaveBeenLastCalledWith('workspace-same-folder')
    const state = booted.controller.getSnapshot().state!
    const target = Object.values(state.panes).find((pane) => state.apps[pane.appId].kind === 'editor')!
    booted.controller.dispatch({
      type: 'createWindow',
      spec: { kind: 'session', sessionId, title: '新会话', directory: '/tmp/data' },
      placement: { targetPaneId: target.id, zone: 'right' },
    })
    const next = booted.controller.getSnapshot().state!
    const app = Object.values(next.apps).find((candidate) => candidate.sessionId === sessionId)!
    expect(app).toMatchObject({ kind: 'session', directory: '/tmp/data' })
    expect(next.focusedPaneId).not.toBeNull()
    expect(booted.sessions.retain).toHaveBeenCalledWith('session-new', {
      source: 'agentWorkStudio',
      facets: { conversation: true },
    })
    booted.controller.dispose()
  })

  it('captures an unvisited native page via main selection and applies the dialog placement', async () => {
    const slotEntries = {
      main: [{ options: { key: 'plugins' } }],
      'sidebar.panellist': [{ options: { id: 'plugins', order: 1, label: '插件' } }],
    }
    const booted = await bootedController(null, true, slotEntries)
    expect(booted.controller.listNativePages()).toEqual([{ panelId: 'plugins', title: '插件' }])
    const state = booted.controller.getSnapshot().state!
    const target = Object.values(state.panes).find((pane) => state.apps[pane.appId].kind === 'editor')!
    expect(
      booted.controller.openNativePageWindow('plugins', '插件', { targetPaneId: target.id, zone: 'left' }),
    ).toBe(true)
    expect(booted.active()).toBe('plugins')
    expect(Object.values(booted.controller.getSnapshot().state!.apps).some((app) => app.kind === 'dsh-page'))
      .toBe(false)
    booted.controller.captureNative('plugins', () => null, {})
    booted.controller.openNativeFromMain('plugins')
    expect(booted.active()).toBe(PANEL_KEY)
    const next = booted.controller.getSnapshot().state!
    expect(Object.values(next.apps).filter((app) => app.kind === 'dsh-page')).toHaveLength(1)
    expect(Object.values(next.panes).some((pane) => next.apps[pane.appId].kind === 'dsh-page')).toBe(true)
    booted.controller.dispose()
  })

  it('notifies waiting Session windows when a reference is acquired or released', async () => {
    const booted = await bootedController(null, true)
    let notifications = 0
    const unsubscribe = booted.controller.subscribeSessionReference(() => {
      notifications++
    })
    booted.controller.openSessionFromMain('session-a')
    const state = booted.controller.getSnapshot().state!
    const app = Object.values(state.apps).find((candidate) => candidate.kind === 'session')!
    const pane = Object.values(state.panes).find((candidate) => candidate.appId === app.id)!
    expect(booted.controller.getSessionReference(app.id)).toBeDefined()
    expect(notifications).toBe(1)
    booted.controller.dispatch({ type: 'closePane', paneId: pane.id })
    expect(booted.controller.getSessionReference(app.id)).toBeUndefined()
    expect(notifications).toBe(2)
    unsubscribe()
    booted.controller.dispose()
  })

  it('skips persistence for runtime-only focus and collapse changes', async () => {
    const booted = await bootedController(null, true)
    await new Promise((resolve) => setTimeout(resolve, 560))
    const save = vi.mocked(workbenchApi.saveState)
    save.mockClear()
    const state = booted.controller.getSnapshot().state!
    const panes = Object.values(state.panes)
    booted.controller.dispatch({ type: 'focusPane', paneId: panes[1].id })
    booted.controller.dispatch({ type: 'toggleCollapsed', paneId: panes[1].id })
    await new Promise((resolve) => setTimeout(resolve, 560))
    expect(save).not.toHaveBeenCalled()
    booted.controller.dispatch({ type: 'renamePage', pageId: state.pages[0].id, name: '重命名工作区' })
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1), { timeout: 1000 })
    booted.controller.dispose()
  })

  it('mirrors focused Session windows into DSH mainView and releases it when focus leaves', async () => {
    const booted = await bootedController(null, true)
    // Restored workbench mode starts without a focused window: the hidden
    // native main reference must not keep acknowledging its old Session.
    await vi.waitFor(() => expect(booted.main()).toBeNull())
    expect(booted.uiWorkspace.clearMain).toHaveBeenCalledTimes(1)
    expect(booted.active()).toBe(PANEL_KEY)

    booted.controller.openSessionFromMain('session-a')
    await vi.waitFor(() => expect(booted.main()).toBe('session-a'))
    expect(booted.uiWorkspace.openSession).toHaveBeenLastCalledWith('session-a')
    expect(booted.active()).toBe(PANEL_KEY)

    const before = booted.controller.getSnapshot().state!
    const editorPane = Object.values(before.panes).find(
      (pane) => before.apps[pane.appId].kind === 'editor',
    )!
    booted.controller.dispatch({ type: 'focusPane', paneId: editorPane.id })
    await vi.waitFor(() => expect(booted.main()).toBeNull())
    expect(booted.uiWorkspace.clearMain).toHaveBeenCalledTimes(2)
    expect(booted.active()).toBe(PANEL_KEY)

    booted.controller.dispatch({ type: 'openSessionWindow', sessionId: 'session-b', title: 'Session B' })
    await vi.waitFor(() => expect(booted.main()).toBe('session-b'))
    expect(booted.uiWorkspace.openSession).toHaveBeenLastCalledWith('session-b')
    expect(booted.active()).toBe(PANEL_KEY)

    const withSessions = booted.controller.getSnapshot().state!
    const sessionA = Object.values(withSessions.apps).find(
      (app) => app.kind === 'session' && app.sessionId === 'session-a',
    )!
    const paneA = Object.values(withSessions.panes).find((pane) => pane.appId === sessionA.id)!
    booted.controller.dispatch({ type: 'focusPane', paneId: paneA.id })
    await vi.waitFor(() => expect(booted.main()).toBe('session-a'))
    expect(booted.uiWorkspace.openSession).toHaveBeenLastCalledWith('session-a')

    booted.controller.dispatch({ type: 'toggleCollapsed', paneId: paneA.id })
    await vi.waitFor(() => expect(booted.main()).toBeNull())
    expect(booted.active()).toBe(PANEL_KEY)
    booted.controller.dispatch({ type: 'toggleCollapsed', paneId: paneA.id })
    await vi.waitFor(() => expect(booted.main()).toBe('session-a'))
    booted.controller.dispose()
  })

  it('stops viewing a Session on page switch and restores native DSH main when leaving workbench', async () => {
    const booted = await bootedController(null, true)
    await vi.waitFor(() => expect(booted.main()).toBeNull())
    booted.controller.openSessionFromMain('session-a')
    await vi.waitFor(() => expect(booted.main()).toBe('session-a'))
    const originalPageId = booted.controller.getSnapshot().state!.activePageId

    booted.controller.dispatch({ type: 'addPage' })
    await vi.waitFor(() => expect(booted.main()).toBeNull())
    expect(booted.controller.getSnapshot().state!.focusedPaneId).toBeNull()
    expect(booted.active()).toBe(PANEL_KEY)

    booted.controller.dispatch({ type: 'setActivePage', pageId: originalPageId })
    booted.controller.setModeEnabled(false)
    expect(booted.main()).toBe('session-a')
    expect(booted.uiWorkspace.openSession).toHaveBeenLastCalledWith('session-a')
    expect(booted.active()).toBeNull()
    booted.controller.dispose()
  })

  it('uses the exact parent-and-mode route when mirroring a focused subagent window', async () => {
    const booted = await bootedController(null, true)
    await vi.waitFor(() => expect(booted.main()).toBeNull())
    booted.controller.dispatch({
      type: 'openSessionWindow',
      sessionId: 'child-session',
      title: 'Child',
      parentSessionId: 'parent-session',
      mode: 'continuable',
    })
    await vi.waitFor(() => expect(booted.main()).toBe('child-session'))
    expect(booted.uiWorkspace.openSession).toHaveBeenLastCalledWith({
      parentSessionId: 'parent-session',
      childSessionId: 'child-session',
      mode: 'continuable',
    })
    expect(booted.active()).toBe(PANEL_KEY)
    booted.controller.dispose()
  })

  it('flushes a dirty HTML buffer before preview and keeps state dirty when writing fails', async () => {
    const booted = await bootedController(null, true)
    const state = booted.controller.getSnapshot().state!
    const editor = Object.values(state.panes).find(
      (pane) => state.apps[pane.appId].kind === 'editor',
    )!
    const path = '/tmp/site/index.html'
    booted.controller.dispatch({ type: 'openFile', paneId: editor.id, path })
    booted.controller.dispatch({ type: 'docLoaded', path, content: '<h1>One</h1>' })
    booted.controller.dispatch({ type: 'docChange', path, content: '<h1>Two</h1>' })
    const write = vi.spyOn(workbenchApi, 'writeFile').mockResolvedValue({ mtimeMs: 1 })

    await booted.controller.flushDirtyDocument(path)
    expect(write).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledWith(path, '<h1>Two</h1>')
    expect(booted.controller.getSnapshot().state!.documents[path]).toMatchObject({
      content: '<h1>Two</h1>',
      savedContent: '<h1>Two</h1>',
    })

    await booted.controller.flushDirtyDocument(path)
    expect(write).toHaveBeenCalledTimes(1)

    booted.controller.dispatch({ type: 'docChange', path, content: '<h1>Three</h1>' })
    write.mockRejectedValueOnce(new Error('disk full'))
    await expect(booted.controller.flushDirtyDocument(path)).rejects.toThrow('disk full')
    expect(booted.controller.getSnapshot().state!.documents[path]).toMatchObject({
      content: '<h1>Three</h1>',
      savedContent: '<h1>Two</h1>',
    })
    booted.controller.dispose()
  })

  it('resolves Session anchors across workspaces and keeps a queued native page attached to its source workspace', async () => {
    const slotEntries = {
      main: [{ options: { key: 'plugins' } }],
      'sidebar.panellist': [{ options: { id: 'plugins', order: 1, label: '插件' } }],
    }
    const booted = await bootedController(null, true, slotEntries)
    await vi.waitFor(() => expect(booted.main()).toBeNull())
    booted.controller.openSessionFromMain('session-a')
    await vi.waitFor(() => expect(booted.main()).toBe('session-a'))
    const sourceState = booted.controller.getSnapshot().state!
    const sourcePage = sourceState.pages.find((page) => page.id === sourceState.activePageId)!
    const sessionApp = Object.values(sourceState.apps).find(
      (app) => app.kind === 'session' && app.sessionId === 'session-a',
    )!
    const sessionPaneId = Object.keys(sourceState.panes).find(
      (paneId) => sourceState.panes[paneId].appId === sessionApp.id,
    )!
    const sourceWorkspaceNo = sourcePage.workspaceNo

    booted.controller.dispatch({ type: 'addPage' })
    const blankState = booted.controller.getSnapshot().state!
    const blankPage = blankState.pages.find((page) => page.id === blankState.activePageId)!
    expect(blankPage.workspaceNo).toBe(sourceWorkspaceNo + 1)
    expect(booted.controller.anchorPaneForSession('session-a')).toBe(sessionPaneId)

    expect(
      booted.controller.openNativePageWindow('plugins', '插件', undefined, sourcePage.id),
    ).toBe(true)
    expect(booted.active()).toBe('plugins')
    booted.controller.openNativeFromMain('plugins')
    expect(booted.active()).toBe(PANEL_KEY)
    const next = booted.controller.getSnapshot().state!
    const native = Object.values(next.apps).find((app) => app.kind === 'dsh-page')!
    const nativePaneId = Object.keys(next.panes).find((paneId) => next.panes[paneId].appId === native.id)!
    expect(collectPaneIds(next.pages.find((page) => page.id === sourcePage.id)!.layout))
      .toContain(nativePaneId)
    expect(collectPaneIds(next.pages.find((page) => page.id === blankPage.id)!.layout))
      .not.toContain(nativePaneId)
    expect(next.activePageId).toBe(sourcePage.id)
    expect(next.pages.find((page) => page.id === sourcePage.id)?.workspaceNo).toBe(sourceWorkspaceNo)
    booted.controller.dispose()
  })

  it('persists stable workspace numbers and restores them before creating another workspace', async () => {
    const booted = await bootedController(null, true)
    booted.controller.dispatch({ type: 'addPage' })
    booted.controller.dispatch({ type: 'addPage' })
    const before = booted.controller.getSnapshot().state!
    expect(before.pages.map((page) => page.workspaceNo)).toEqual([1, 2, 3])
    await vi.waitFor(() => {
      const saved = vi.mocked(workbenchApi.saveState).mock.calls.at(-1)?.[0]
      expect(saved?.pages.map((page) => page.workspaceNo)).toEqual([1, 2, 3])
      expect(saved?.nextWorkspaceNo).toBe(4)
    })
    booted.controller.dispose()

    const secondHarness = makeHarness(null)
    vi.spyOn(workbenchApi, 'bootstrap').mockResolvedValue({
      root: '/tmp/home',
      home: '/tmp/home',
      state: toPersistedState(before),
    })
    const restored = new WorkbenchController(secondHarness.ctx)
    restored.start()
    await vi.waitFor(() => expect(restored.getSnapshot().booting).toBe(false))
    const state = restored.getSnapshot().state!
    expect(state.pages.map((page) => page.workspaceNo)).toEqual([1, 2, 3])
    expect(state.nextWorkspaceNo).toBe(4)
    restored.dispatch({ type: 'addPage' })
    expect(restored.getSnapshot().state!.pages.at(-1)?.workspaceNo).toBe(4)
    restored.dispose()
  })
})

describe('WorkbenchController terminal page lifecycle', () => {
  it('closes an exited local terminal page even when inactive and removes the window with its last page', async () => {
    const booted = await bootedController(null, true)
    const { controller } = booted
    const kill = vi.spyOn(workbenchApi, 'ptyKill').mockResolvedValue({})
    vi.spyOn(workbenchApi, 'ptyStart').mockImplementation(async (request) => ({
      id: request.key,
      shell: '/bin/zsh',
      cwd: request.cwd ?? '/tmp/home',
    }))
    vi.spyOn(workbenchApi, 'ptyRead').mockResolvedValue({
      chunks: [],
      next: 0,
      exited: true,
      code: 0,
      cwd: '/tmp/home',
    })

    let state = controller.getSnapshot().state!
    const paneId = Object.keys(state.panes).find(
      (id) => state.apps[state.panes[id].appId]?.kind === 'terminal',
    )!
    const appId = state.panes[paneId].appId
    controller.dispatch({ type: 'newTerminalTab', paneId })
    state = controller.getSnapshot().state!
    const [first, second] = state.apps[appId].terminalTabs!
    try {
      // The first page is inactive; its runtime must still close it without
      // touching the active page in the same window.
      getLocalTerminalRuntime(first.id, first.directory).ensureStarted()
      await vi.waitFor(() => {
        const next = controller.getSnapshot().state!
        expect(next.panes[paneId]).toBeDefined()
        expect(next.apps[appId]?.terminalTabs?.map((tab) => tab.id)).toEqual([second.id])
      })
      expect(kill).toHaveBeenCalledWith(first.id)
      expect(kill).not.toHaveBeenCalledWith(second.id)

      getLocalTerminalRuntime(second.id, second.directory).ensureStarted()
      await vi.waitFor(() => {
        const next = controller.getSnapshot().state!
        expect(next.panes[paneId]).toBeUndefined()
        expect(next.apps[appId]).toBeUndefined()
      })
      expect(kill).toHaveBeenCalledWith(second.id)
    } finally {
      clearLocalTerminalRuntimes()
      controller.dispose()
    }
  })

  it('keeps terminal backends alive across page moves and splits, and closes only removed pages', async () => {
    const booted = await bootedController(null, true)
    const { controller } = booted
    const kill = vi.spyOn(workbenchApi, 'ptyKill').mockResolvedValue({})
    const closeDshTerminal = vi.fn()
    controller.setSidebarBridge({
      viewForDshTerminal: vi.fn(),
      closeDshTerminal,
      refresh: vi.fn(),
    })

    let state = controller.getSnapshot().state!
    const localPane = Object.keys(state.panes).find(
      (paneId) => state.apps[state.panes[paneId].appId]?.kind === 'terminal',
    )!
    const localAppId = state.panes[localPane].appId
    controller.dispatch({ type: 'newTerminalTab', paneId: localPane })
    state = controller.getSnapshot().state!
    const localTabs = state.apps[localAppId].terminalTabs!
    const movedTab = localTabs[0]
    controller.dispatch({ type: 'splitTerminalTab', paneId: localPane, tabId: movedTab.id })
    expect(kill).not.toHaveBeenCalled()

    state = controller.getSnapshot().state!
    const splitPane = Object.keys(state.panes).find(
      (paneId) => paneId !== localPane
        && state.apps[state.panes[paneId].appId]?.terminalTabs?.[0]?.id === movedTab.id,
    )!
    expect(splitPane).toBeDefined()
    controller.dispatch({ type: 'newTerminalTab', paneId: localPane })
    state = controller.getSnapshot().state!
    const extraLocal = state.apps[localAppId].terminalTabs!.at(-1)!
    controller.dispatch({ type: 'closeTerminalTab', paneId: localPane, tabId: extraLocal.id })
    expect(kill).toHaveBeenCalledTimes(1)
    expect(kill).toHaveBeenCalledWith(extraLocal.id)

    controller.dispatch({
      type: 'openDshTerminalWindow',
      sessionId: 'session-a',
      terminalId: 'terminal-1',
      title: 'Agent shell',
      directory: '/tmp/home',
    })
    state = controller.getSnapshot().state!
    const dshPane = Object.keys(state.panes).find(
      (paneId) => state.apps[state.panes[paneId].appId]?.kind === 'dsh-terminal',
    )!
    const dshAppId = state.panes[dshPane].appId
    controller.dispatch({ type: 'newTerminalTab', paneId: dshPane })
    state = controller.getSnapshot().state!
    const newDshTab = state.apps[dshAppId].terminalTabs!.at(-1)!
    controller.dispatch({
      type: 'mergeTerminalWindow',
      sourcePaneId: dshPane,
      targetPaneId: localPane,
    })
    expect(closeDshTerminal).not.toHaveBeenCalled()
    expect(kill).toHaveBeenCalledTimes(1)

    controller.dispatch({ type: 'closeTerminalTab', paneId: localPane, tabId: newDshTab.id })
    expect(closeDshTerminal).toHaveBeenCalledTimes(1)
    expect(closeDshTerminal).toHaveBeenCalledWith(
      expect.objectContaining({
        id: newDshTab.id,
        kind: 'dsh-terminal',
        sessionId: 'session-a',
      }),
      newDshTab.id,
    )
    controller.dispose()
  })

  it('ends every page backend when a multi-tab terminal window closes', async () => {
    const booted = await bootedController(null, true)
    const { controller } = booted
    const kill = vi.spyOn(workbenchApi, 'ptyKill').mockResolvedValue({})
    const closeDshTerminal = vi.fn()
    controller.setSidebarBridge({
      viewForDshTerminal: vi.fn(),
      closeDshTerminal,
      refresh: vi.fn(),
    })

    let state = controller.getSnapshot().state!
    const localPane = Object.keys(state.panes).find(
      (paneId) => state.apps[state.panes[paneId].appId]?.kind === 'terminal',
    )!
    const localAppId = state.panes[localPane].appId
    controller.dispatch({ type: 'newTerminalTab', paneId: localPane })
    state = controller.getSnapshot().state!
    const localTabIds = state.apps[localAppId].terminalTabs!.map((tab) => tab.id)
    controller.dispatch({ type: 'closePane', paneId: localPane })
    expect(kill.mock.calls.map(([id]) => id).sort()).toEqual(localTabIds.sort())

    controller.dispatch({
      type: 'openDshTerminalWindow',
      sessionId: 'session-a',
      terminalId: 'terminal-1',
      title: 'Agent shell',
      directory: '/tmp/home',
    })
    state = controller.getSnapshot().state!
    const dshPane = Object.keys(state.panes).find(
      (paneId) => state.apps[state.panes[paneId].appId]?.kind === 'dsh-terminal',
    )!
    const dshAppId = state.panes[dshPane].appId
    controller.dispatch({ type: 'newTerminalTab', paneId: dshPane })
    state = controller.getSnapshot().state!
    const dshTabIds = state.apps[dshAppId].terminalTabs!.map((tab) => tab.id)
    controller.dispatch({ type: 'closePane', paneId: dshPane })
    expect(closeDshTerminal.mock.calls.map(([, id]) => id).sort()).toEqual(dshTabIds.sort())
    controller.dispose()
  })
})
