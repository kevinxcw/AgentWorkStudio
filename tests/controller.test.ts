import { afterEach, describe, expect, it, vi } from 'vitest'
import { PANEL_KEY } from '../src/client/constants'
import { workbenchApi } from '../src/client/api'
import { WorkbenchController } from '../src/client/workbenchController'
import { createInitialState, toPersistedState } from '../src/client/ui/state/workbench'

function makeHarness(activePanelId: string | null = null) {
  let active = activePanelId
  const selected: (string | null)[] = []
  const releases: Array<() => void> = []
  const sessions = {
    list: {
      getSnapshot: () => ({
        ids: ['session-a'],
        byId: {
          'session-a': {
            displayTitle: 'Session A',
            retainedBy: { mainView: 1 },
          },
        },
      }),
    },
    retain: vi.fn(() => {
      const release = vi.fn()
      releases.push(release)
      return { release }
    }),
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
      entries: () => [],
      entriesOfSlot: () => [],
      subscribe: () => () => undefined,
    },
    sessions,
  }
  return { ctx, sessions, selected, releases, active: () => active }
}

async function bootedController(activePanelId: string | null, modeEnabled: boolean) {
  const harness = makeHarness(activePanelId)
  const initial = { ...createInitialState('/tmp/home'), modeEnabled }
  vi.spyOn(workbenchApi, 'bootstrap').mockResolvedValue({ root: '/tmp/home', state: toPersistedState(initial) })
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
})
