import { describe, expect, it, vi } from 'vitest'
import { workbenchApi } from '../src/client/api'
import {
  installSidebarRightBridge,
  parseFileAddress,
  parseSubagentChatAddress,
} from '../src/client/sidebarRightBridge'

function fixture() {
  const dispatched: any[] = []
  const controller: any = {
    subscribe: () => () => undefined,
    getSnapshot: () => ({
      state: { apps: {}, panes: {}, pages: [], activePageId: 'page' },
    }),
    isEnabled: () => true,
    dispatch: (action: any) => dispatched.push(action),
    sourceSessionId: () => 'parent-session',
    anchorPaneForSession: () => undefined,
    flushDirtyDocument: vi.fn(async () => undefined),
    setSidebarBridge: vi.fn(),
    fallbackToNativeSidebar: vi.fn(async () => true),
  }
  const sidebar: any = {
    openResource: vi.fn(),
    openResourceIn: vi.fn(),
    openTab: vi.fn(),
    openTabIn: vi.fn(),
    openContent: vi.fn(),
    openTabFromTarget: vi.fn(),
  }
  const sessions: any = {
    list: {
      getSnapshot: () => ({
        byId: {
          'parent-session': { displayTitle: 'Parent' },
          child: { displayTitle: 'Child' },
        },
      }),
    },
  }
  const ctx: any = {
    get: (name: string) => (name === 'sidebarRight' ? sidebar : undefined),
    sessions,
  }
  return { dispatched, controller, sidebar, ctx }
}

describe('DSH sidebar-right bridge routing', () => {
  it('parses encoded file and subagent resource addresses', () => {
    expect(parseFileAddress('dsh-resource://file/session/s1/home/me/a%20b%23c.md')).toEqual({
      scope: 'session',
      sessionId: 's1',
      path: 'home/me/a b#c.md',
    })
    expect(parseFileAddress('dsh-resource://file/absolute/home/me/a%20b.md')).toEqual({
      scope: 'absolute',
      path: '/home/me/a b.md',
    })
    expect(parseFileAddress('dsh-resource://file/absolute/C:/notes/a.md')).toEqual({
      scope: 'absolute',
      path: 'C:/notes/a.md',
    })
    expect(parseFileAddress('https://example.com/a.md')).toBeUndefined()

    expect(parseSubagentChatAddress(
      'dsh-resource://subagentchat/session/child?parent=parent-session&mode=continuable',
    )).toEqual({ sessionId: 'child', parentSessionId: 'parent-session', mode: 'continuable' })
    expect(parseSubagentChatAddress('dsh-resource://subagentchat/session/root')).toEqual({
      sessionId: 'root',
    })
    expect(parseSubagentChatAddress(
      'dsh-resource://subagentchat/session/child?parent=parent-session&mode=bad',
    )).toBeUndefined()
  })

  it('turns subagent resources and terminal tabs into workbench windows', () => {
    const { dispatched, controller, sidebar, ctx } = fixture()
    const dispose = installSidebarRightBridge(ctx as any, controller)
    sidebar.openResource(
      'dsh-resource://subagentchat/session/child?parent=parent-session&mode=continuable',
      { kind: 'subagentchat' },
    )
    expect(dispatched[0]).toMatchObject({
      type: 'openSessionWindow',
      sessionId: 'child',
      parentSessionId: 'parent-session',
      mode: 'continuable',
      title: 'Child',
    })

    sidebar.openTabIn('parent-session', 'terminal', { params: { terminalId: 'terminal-1' } })
    expect(dispatched[1]).toMatchObject({
      type: 'openDshTerminalWindow',
      sessionId: 'parent-session',
      terminalId: 'terminal-1',
    })
    expect(dispatched).toHaveLength(2)
    dispose()
  })

  it('replays unsupported content through DSH after leaving workbench mode', async () => {
    const { controller, sidebar, ctx } = fixture()
    const originalOpenContent = sidebar.openContent
    const dispose = installSidebarRightBridge(ctx as any, controller)
    sidebar.openContent('compaction-summary', { summaryMarkdown: '# summary' }, { key: 'one' })
    await vi.waitFor(() => {
      expect(controller.fallbackToNativeSidebar).toHaveBeenCalledWith('parent-session')
      expect(originalOpenContent).toHaveBeenCalledWith(
        'compaction-summary',
        { summaryMarkdown: '# summary' },
        { key: 'one' },
      )
    })
    dispose()
  })

  it('opens browser tabs as workbench windows and only forwards HTTP(S) URLs', () => {
    const { dispatched, controller, sidebar, ctx } = fixture()
    controller.anchorPaneForSession = () => 'parent-pane'
    const dispose = installSidebarRightBridge(ctx as any, controller)
    sidebar.openTab('browser', { params: { url: 'example.com/login' } })
    expect(dispatched[0]).toMatchObject({
      type: 'createWindow',
      spec: { kind: 'browser', url: 'https://example.com/login' },
      placement: { targetPaneId: 'parent-pane', zone: 'right' },
    })

    sidebar.openTab('browser', { params: { url: 'javascript:alert(1)' } })
    expect(dispatched[1]).toMatchObject({
      type: 'createWindow',
      spec: { kind: 'browser' },
    })
    expect(dispatched[1].spec.url).toBeUndefined()
    expect(controller.fallbackToNativeSidebar).not.toHaveBeenCalled()
    dispose()
  })

  it('restores the DSH methods when the bridge is disposed', () => {
    const { controller, sidebar, ctx } = fixture()
    const original = sidebar.openTab
    const dispose = installSidebarRightBridge(ctx as any, controller)
    expect(sidebar.openTab).not.toBe(original)
    dispose()
    expect(sidebar.openTab).toBe(original)
    expect(controller.setSidebarBridge).toHaveBeenLastCalledWith(undefined)
  })

  it('opens HTML file resources through the workbench browser after flushing the buffer', async () => {
    const { dispatched, controller, sidebar, ctx } = fixture()
    controller.anchorPaneForSession = () => 'parent-pane'
    const stat = vi.spyOn(workbenchApi, 'statPath').mockResolvedValue({
      path: '/tmp/site/index.html',
      kind: 'file',
      size: 64,
      mtimeMs: 1,
    })
    const dispose = installSidebarRightBridge(ctx as any, controller)
    try {
      sidebar.openResource('dsh-resource://file/absolute/tmp/site/index.html', {})
      await vi.waitFor(() => {
        expect(dispatched).toContainEqual({
          type: 'openLinkedFile',
          fromPaneId: 'parent-pane',
          path: '/tmp/site/index.html',
        })
      })
      expect(controller.flushDirtyDocument).toHaveBeenCalledWith('/tmp/site/index.html')
      expect(stat).toHaveBeenCalledWith('/tmp/site/index.html')
    } finally {
      stat.mockRestore()
      dispose()
    }
  })

  it('marks roster and official Agent terminal opens as background work without ambient placement', () => {
    const { dispatched, controller, sidebar } = fixture()
    const state: any = {
      pages: [{
        id: 'page-a',
        workspaceNo: 1,
        name: 'Session workspace',
        layout: { type: 'pane', paneId: 'session-pane' },
      }],
      activePageId: 'page-a',
      focusedPaneId: 'session-pane',
      panes: { 'session-pane': { id: 'session-pane', appId: 'session-app' } },
      apps: {
        'session-app': {
          id: 'session-app',
          kind: 'session',
          sessionId: 'session-a',
          title: 'Session A',
        },
      },
    }
    controller.getSnapshot = () => ({ state })
    controller.anchorPaneForSession = (sessionId?: string) =>
      sessionId === 'session-a' ? 'session-pane' : undefined
    const rosterListeners = new Map<string, (roster: readonly any[]) => void>()
    const stop = vi.fn()
    const terminals = {
      retainTabs: vi.fn(),
      watch: vi.fn((sessionId: string, listener: (roster: readonly any[]) => void) => {
        rosterListeners.set(sessionId, listener)
        return stop
      }),
    }
    const ctx: any = {
      get: (name: string) => {
        if (name === 'sidebarRight') return sidebar
        if (name === 'webTerminals') return terminals
        return undefined
      },
      sessions: {
        list: {
          getSnapshot: () => ({
            byId: {
              'session-a': { displayTitle: 'Session A', cwd: '/tmp/project' },
            },
          }),
        },
      },
    }
    const dispose = installSidebarRightBridge(ctx, controller)
    expect(rosterListeners.has('session-a')).toBe(true)

    rosterListeners.get('session-a')!([{
      id: 'agent-running',
      origin: 'agent',
      state: 'running',
      control: 'agent',
      title: 'Agent shell',
    }])
    expect(dispatched[0]).toMatchObject({
      type: 'openDshTerminalWindow',
      sessionId: 'session-a',
      terminalId: 'agent-running',
      title: 'Agent shell',
      activate: false,
    })
    expect(dispatched[0].placement).toBeUndefined()

    // DSH's own AgentTerminalOpener calls the same Session-scoped API for a
    // terminal already known to be Agent-originated and running.
    sidebar.openTabIn('session-a', 'terminal', { params: { terminalId: 'agent-running' } })
    expect(dispatched[1]).toMatchObject({
      type: 'openDshTerminalWindow',
      sessionId: 'session-a',
      terminalId: 'agent-running',
      activate: false,
    })
    expect(dispatched[1].placement).toBeUndefined()

    // An explicitly opened existing/user terminal still reveals its window
    // through the Session-owned anchor.
    sidebar.openTabIn('session-a', 'terminal', { params: { terminalId: 'user-owned' } })
    expect(dispatched[2]).toMatchObject({
      type: 'openDshTerminalWindow',
      sessionId: 'session-a',
      terminalId: 'user-owned',
      placement: { targetPaneId: 'session-pane', zone: 'right' },
    })
    expect(dispatched[2].activate).toBeUndefined()
    dispose()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('retains every tab in a multi-page DSH terminal window and closes only the ended page', () => {
    const { dispatched, controller, sidebar } = fixture()
    const state: any = {
      pages: [{
        id: 'page-a',
        workspaceNo: 1,
        name: 'Session workspace',
        layout: { type: 'pane', paneId: 'terminal-pane' },
      }],
      activePageId: 'page-a',
      focusedPaneId: 'terminal-pane',
      panes: { 'terminal-pane': { id: 'terminal-pane', appId: 'terminal-app' } },
      apps: {
        'terminal-app': {
          id: 'terminal-app',
          kind: 'dsh-terminal',
          sessionId: 'session-a',
          title: 'Agent shell',
          activeTerminalTabId: 'tab-one',
          terminalTabs: [
            {
              id: 'tab-one',
              kind: 'dsh-terminal',
              sessionId: 'session-a',
              dshTerminalId: 'terminal-one',
              title: 'Agent shell',
            },
            {
              id: 'tab-two',
              kind: 'dsh-terminal',
              sessionId: 'session-b',
              dshTerminalId: 'terminal-two',
              title: 'Second session',
            },
          ],
        },
      },
    }
    controller.getSnapshot = () => ({ state })
    const watchers = new Map<string, (roster: readonly any[]) => void>()
    const stop = vi.fn()
    const retainTabs = vi.fn()
    const terminals = {
      retainTabs,
      watch: vi.fn((sessionId: string, listener: (roster: readonly any[]) => void) => {
        watchers.set(sessionId, listener)
        return stop
      }),
    }
    const ctx: any = {
      get: (name: string) => {
        if (name === 'sidebarRight') return sidebar
        if (name === 'webTerminals') return terminals
        return undefined
      },
      sessions: { list: { getSnapshot: () => ({ byId: {} }) } },
    }
    const dispose = installSidebarRightBridge(ctx, controller)
    expect([...watchers.keys()].sort()).toEqual(['session-a', 'session-b'])
    expect(retainTabs).toHaveBeenCalledWith(expect.arrayContaining([
      { sessionId: 'session-a', tabId: 'tab-one', contentId: 'aws-dsh-terminal:tab-one' },
      { sessionId: 'session-b', tabId: 'tab-two', contentId: 'aws-dsh-terminal:tab-two' },
    ]))

    watchers.get('session-a')!([{
      id: 'terminal-one',
      origin: 'agent',
      state: 'running',
      control: 'agent',
      title: 'Agent shell',
    }])
    watchers.get('session-a')!([])
    expect(dispatched).toContainEqual({
      type: 'closeTerminalTab',
      paneId: 'terminal-pane',
      tabId: 'tab-one',
    })
    expect(dispatched.some((action) => action.type === 'closePane')).toBe(false)
    dispose()
  })

  it('binds DSH terminal views and closes them by the stable page id', () => {
    const { controller, sidebar } = fixture()
    const retainTabs = vi.fn()
    const view = vi.fn(() => ({ fakeView: true }))
    const close = vi.fn()
    const terminals = {
      retainTabs,
      view,
      close,
      boundTerminal: vi.fn(() => 'bound-terminal'),
    }
    const ctx: any = {
      get: (name: string) => {
        if (name === 'sidebarRight') return sidebar
        if (name === 'webTerminals') return terminals
        return undefined
      },
      sessions: { list: { getSnapshot: () => ({ byId: {} }) } },
    }
    const dispose = installSidebarRightBridge(ctx, controller)
    const bridge = controller.setSidebarBridge.mock.calls.at(-1)![0]
    const tab = {
      id: 'tab-page',
      kind: 'dsh-terminal',
      sessionId: 'session-a',
      dshTerminalId: 'terminal-existing',
    }
    expect(bridge.viewForDshTerminal(tab, 'tab-page')).toEqual({ fakeView: true })
    expect(view).toHaveBeenCalledWith(
      'session-a',
      'tab-page',
      'aws-dsh-terminal:tab-page',
      'terminal-existing',
      undefined,
    )
    bridge.closeDshTerminal(tab, 'tab-page')
    expect(close).toHaveBeenCalledWith(
      'session-a',
      'tab-page',
      'aws-dsh-terminal:tab-page',
      'terminal-existing',
    )
    bridge.closeDshTerminal({ sessionId: 'session-a' }, 'tab-new')
    expect(terminals.boundTerminal).toHaveBeenCalledWith('session-a', 'aws-dsh-terminal:tab-new')
    expect(close).toHaveBeenLastCalledWith(
      'session-a',
      'tab-new',
      'aws-dsh-terminal:tab-new',
      'bound-terminal',
    )
    dispose()
  })

  it('closes exited DSH terminal pages, including tabs bound only by content id', () => {
    const { dispatched, controller, sidebar } = fixture()
    const state: any = {
      pages: [{
        id: 'page-a',
        workspaceNo: 1,
        name: 'Session workspace',
        layout: { type: 'pane', paneId: 'terminal-pane' },
      }],
      activePageId: 'page-a',
      focusedPaneId: 'terminal-pane',
      panes: { 'terminal-pane': { id: 'terminal-pane', appId: 'terminal-app' } },
      apps: {
        'terminal-app': {
          id: 'terminal-app',
          kind: 'dsh-terminal',
          sessionId: 'session-a',
          title: 'Agent shell',
          activeTerminalTabId: 'tab-one',
          terminalTabs: [
            {
              id: 'tab-one',
              kind: 'dsh-terminal',
              sessionId: 'session-a',
              dshTerminalId: 'terminal-one',
              title: 'First',
            },
            {
              id: 'tab-bound',
              kind: 'dsh-terminal',
              sessionId: 'session-a',
              title: 'Bound later',
            },
            {
              id: 'tab-two',
              kind: 'dsh-terminal',
              sessionId: 'session-b',
              dshTerminalId: 'terminal-two',
              title: 'Other session',
            },
          ],
        },
      },
    }
    controller.getSnapshot = () => ({ state })
    const watchers = new Map<string, (roster: readonly any[]) => void>()
    const stop = vi.fn()
    const boundTerminal = vi.fn((sessionId: string, contentId: string) =>
      sessionId === 'session-a' && contentId === 'aws-dsh-terminal:tab-bound'
        ? 'terminal-bound'
        : undefined,
    )
    const terminals = {
      retainTabs: vi.fn(),
      watch: vi.fn((sessionId: string, listener: (roster: readonly any[]) => void) => {
        watchers.set(sessionId, listener)
        return stop
      }),
      boundTerminal,
    }
    const ctx: any = {
      get: (name: string) => {
        if (name === 'sidebarRight') return sidebar
        if (name === 'webTerminals') return terminals
        return undefined
      },
      sessions: { list: { getSnapshot: () => ({ byId: {} }) } },
    }
    const dispose = installSidebarRightBridge(ctx, controller)

    watchers.get('session-a')!([
      { id: 'terminal-one', origin: 'user', state: 'running', control: 'user', title: 'First' },
      { id: 'terminal-bound', origin: 'user', state: 'running', control: 'user', title: 'Bound later' },
    ])
    expect(dispatched).toEqual([])

    watchers.get('session-a')!([
      { id: 'terminal-one', origin: 'user', state: 'exited', control: 'user', title: 'First' },
      { id: 'terminal-bound', origin: 'user', state: 'exited', control: 'user', title: 'Bound later' },
    ])
    expect(dispatched).toContainEqual({
      type: 'closeTerminalTab',
      paneId: 'terminal-pane',
      tabId: 'tab-one',
    })
    expect(dispatched).toContainEqual({
      type: 'closeTerminalTab',
      paneId: 'terminal-pane',
      tabId: 'tab-bound',
    })
    expect(dispatched).toHaveLength(2)
    expect(boundTerminal).toHaveBeenCalledWith('session-a', 'aws-dsh-terminal:tab-bound')
    dispose()
  })
})
