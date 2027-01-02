import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AppInstance } from '../src/shared/types'
import { collectPaneIds } from '../src/client/ui/state/layout'
import {
  cancelPaneEditFocus,
  consumePaneEditFocus,
  getPaneEditFocusRequest,
  isShortcutEditableApp,
  preferredShortcutPane,
  requestPaneEditFocus,
  subscribePaneEditFocus,
} from '../src/client/ui/state/paneEditFocus'
import {
  createInitialState,
  fromPersistedState,
  toPersistedState,
  workbenchReducer,
} from '../src/client/ui/state/workbench'

const HOME = '/tmp/home'
const app = (kind: AppInstance['kind']): AppInstance => ({ id: `app-${kind}`, kind })

function paneOfKind(
  state: ReturnType<typeof createInitialState>,
  kind: string,
): string {
  const paneId = Object.keys(state.panes).find((id) => state.apps[state.panes[id].appId]?.kind === kind)
  if (!paneId) throw new Error(`missing ${kind} pane`)
  return paneId
}

describe('keyboard-switch edit focus target', () => {
  it('supports only editor, terminal, DSH terminal and Session panes', () => {
    for (const kind of ['editor', 'terminal', 'dsh-terminal', 'session'] as const) {
      expect(isShortcutEditableApp(app(kind))).toBe(true)
    }
    for (const kind of ['files', 'browser', 'image', 'document', 'dsh-page'] as const) {
      expect(isShortcutEditableApp(app(kind))).toBe(false)
    }
    expect(isShortcutEditableApp(undefined)).toBe(false)
  })

  it('skips the leading Files window when no runtime focus exists', () => {
    const state = createInitialState(HOME)
    const editor = paneOfKind(state, 'editor')
    expect(state.focusedPaneId).toBeNull()
    expect(preferredShortcutPane(state)).toBe(editor)
  })

  it('keeps the remembered focus even when it is an unsupported window', () => {
    let state = createInitialState(HOME)
    const files = paneOfKind(state, 'files')
    state = workbenchReducer(state, { type: 'focusPane', paneId: files })
    expect(preferredShortcutPane(state)).toBe(files)
  })

  it('falls back to a visible editable window when the remembered one is rolled up', () => {
    let state = createInitialState(HOME)
    const editor = paneOfKind(state, 'editor')
    const terminal = paneOfKind(state, 'terminal')
    state = workbenchReducer(state, { type: 'focusPane', paneId: editor })
    state = workbenchReducer(state, { type: 'toggleCollapsed', paneId: editor })
    expect(state.collapsedPaneIds).toContain(editor)
    expect(preferredShortcutPane(state)).toBe(terminal)
  })

  it('returns the first visible window when a workspace has no editable window', () => {
    let state = createInitialState(HOME)
    state = workbenchReducer(state, { type: 'addPage' })
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'browser', url: 'https://example.com/', directory: HOME },
      placement: { targetPaneId: null, zone: 'fill' },
    })
    // Persisted state drops the runtime focus memory, like restarting DSH.
    const restarted = fromPersistedState(toPersistedState(state))
    const browser = Object.keys(restarted.panes).find(
      (id) => restarted.apps[restarted.panes[id].appId]?.kind === 'browser',
    )
    expect(restarted.focusedPaneId).toBeNull()
    expect(preferredShortcutPane(restarted)).toBe(browser)
  })

  it('returns null for a blank workspace and for one with only rolled-up windows', () => {
    let state = createInitialState(HOME)
    state = workbenchReducer(state, { type: 'addPage' })
    expect(preferredShortcutPane(state)).toBeNull()
    const homeLayout = state.pages.find((page) => page.name === '主页')?.layout
    const homePaneIds = collectPaneIds(homeLayout!)
    state = {
      ...state,
      collapsedPaneIds: homePaneIds,
      activePageId: state.pages[0].id,
      focusedPaneId: null,
    }
    expect(preferredShortcutPane(state)).toBeNull()
  })
})

describe('pane edit focus handoff store', () => {
  beforeEach(() => cancelPaneEditFocus())
  afterEach(() => cancelPaneEditFocus())

  it('publishes numbered requests and lets only the latest request be consumed', () => {
    const seen: Array<{ paneId: string; nonce: number }> = []
    const unsubscribe = subscribePaneEditFocus((request) => seen.push(request))
    const first = requestPaneEditFocus('pane-a')
    const second = requestPaneEditFocus('pane-b')
    expect(first.nonce).toBeLessThan(second.nonce)
    expect(seen).toEqual([first, second])
    expect(getPaneEditFocusRequest()).toEqual(second)

    consumePaneEditFocus(first.nonce)
    expect(getPaneEditFocusRequest()).toEqual(second)
    consumePaneEditFocus(second.nonce)
    expect(getPaneEditFocusRequest()).toBeNull()
    unsubscribe()
  })

  it('cancels a pending request and stops notifying unsubscribed listeners', () => {
    let count = 0
    const unsubscribe = subscribePaneEditFocus(() => { count += 1 })
    requestPaneEditFocus('pane-a')
    cancelPaneEditFocus()
    expect(getPaneEditFocusRequest()).toBeNull()
    unsubscribe()
    requestPaneEditFocus('pane-b')
    expect(count).toBe(1)
  })
})
