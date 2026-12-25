import { describe, expect, it } from 'vitest'
import type { WorkbenchState } from '../src/shared/types'
import {
  createDefaultWorkbenchSettings,
  isValidWorkbenchSettings,
  workbenchSettingsEqual,
} from '../src/shared/workbenchSettings'
import {
  createInitialState,
  fromPersistedState,
  toPersistedState,
  workbenchReducer,
} from '../src/client/ui/state/workbench'
import { collectPaneIds } from '../src/client/ui/state/layout'
import { migratePersistedState, isValidPersistedState } from '../src/shared/validateState'

const HOME = '/tmp/preferences-home'

function customSettings(state: WorkbenchState) {
  return {
    ...state.settings,
    idleUnloadSeconds: 60,
    terminal: {
      ...state.settings.terminal,
      fontSize: 18,
      fontFamily: 'menlo' as const,
      cursorBlink: false,
      scrollback: 16000,
    },
    files: { showHiddenByDefault: true },
    shortcuts: {
      'workspace.1': { enabled: false },
      'pane.collapse': { binding: { key: 'k', meta: false, ctrl: true, alt: true, shift: false } },
    },
  }
}

describe('unified workbench settings in persistent state', () => {
  it('starts with complete defaults shared by workbench, terminal, files and shortcuts', () => {
    const state = createInitialState(HOME)
    const defaults = createDefaultWorkbenchSettings()
    expect(state.schemaVersion).toBe(12)
    expect(state.settings).toEqual(defaults)
    expect(state.settings).not.toBe(defaults)
    expect(state.settings.terminal).not.toBe(defaults.terminal)
    expect(defaults).toEqual({
      idleUnloadSeconds: 300,
      terminal: { fontSize: 13, fontFamily: 'auto', cursorBlink: true, scrollback: 8000 },
      files: { showHiddenByDefault: false },
      shortcuts: {},
    })
  })

  it('accepts a valid settings replacement and preserves it across persistence', () => {
    let state = createInitialState(HOME)
    const settings = customSettings(state)
    state = workbenchReducer(state, { type: 'setWorkbenchSettings', settings })
    expect(state.settings).toEqual(settings)
    const persisted = toPersistedState(state)
    expect(persisted.settings).toEqual(settings)
    expect(isValidPersistedState(persisted)).toBe(true)
    expect(migratePersistedState(persisted)).toEqual(persisted)
    const restored = fromPersistedState(persisted)
    expect(restored.settings).toEqual(settings)
  })

  it('returns the same state for equal or invalid settings', () => {
    const state = createInitialState(HOME)
    const equal = workbenchReducer(state, {
      type: 'setWorkbenchSettings',
      settings: createDefaultWorkbenchSettings(),
    })
    expect(equal).toBe(state)
    const invalidFont = workbenchReducer(state, {
      type: 'setWorkbenchSettings',
      settings: { ...state.settings, terminal: { ...state.settings.terminal, fontSize: 100 } },
    })
    expect(invalidFont).toBe(state)
    const invalidShortcut = workbenchReducer(state, {
      type: 'setWorkbenchSettings',
      settings: {
        ...state.settings,
        shortcuts: { 'workspace.1': { binding: { key: '', meta: false, ctrl: false, alt: false, shift: false } } },
      },
    })
    expect(invalidShortcut).toBe(state)
  })

  it('validates every nested settings boundary', () => {
    const valid = createDefaultWorkbenchSettings()
    expect(isValidWorkbenchSettings(valid)).toBe(true)
    expect(isValidWorkbenchSettings({ ...valid, idleUnloadSeconds: -1 })).toBe(false)
    expect(isValidWorkbenchSettings({ ...valid, idleUnloadSeconds: 1.5 })).toBe(false)
    expect(isValidWorkbenchSettings({ ...valid, terminal: { ...valid.terminal, fontSize: 8 } })).toBe(false)
    expect(isValidWorkbenchSettings({ ...valid, terminal: { ...valid.terminal, scrollback: 999 } })).toBe(false)
    expect(isValidWorkbenchSettings({ ...valid, terminal: { ...valid.terminal, fontFamily: 'comic' } })).toBe(false)
    expect(isValidWorkbenchSettings({ ...valid, terminal: { ...valid.terminal, cursorBlink: 'yes' } })).toBe(false)
    expect(isValidWorkbenchSettings({ ...valid, files: { showHiddenByDefault: 1 } })).toBe(false)
    expect(isValidWorkbenchSettings({ ...valid, shortcuts: null })).toBe(false)
    expect(workbenchSettingsEqual(valid, createDefaultWorkbenchSettings())).toBe(true)
  })

  it('migrates a schema 11 snapshot by adding defaults without changing windows, documents or numbering', () => {
    const current = createInitialState(HOME)
    const persisted = toPersistedState(current)
    const legacy: Record<string, unknown> = {
      ...persisted,
      schemaVersion: 11,
      pages: [{ ...persisted.pages[0], workspaceNo: 9 }],
      nextWorkspaceNo: 12,
    }
    delete legacy.settings
    const migrated = migratePersistedState(legacy)
    expect(migrated?.schemaVersion).toBe(12)
    expect(migrated?.settings).toEqual(createDefaultWorkbenchSettings())
    expect(migrated?.pages[0].workspaceNo).toBe(9)
    expect(migrated?.nextWorkspaceNo).toBe(12)
    expect(migrated?.apps).toEqual(persisted.apps)
    expect(migrated?.documents).toEqual(persisted.documents)
    expect(migrated?.editorSettings).toEqual(persisted.editorSettings)
    expect(migrated?.nextWorkspaceNo).toBe(12)
  })

  it('keeps editor settings separate while sharing one source for the settings center', () => {
    const state = createInitialState(HOME)
    const next = workbenchReducer(state, {
      type: 'setEditorSettings',
      settings: { ...state.editorSettings, fontSize: 18, wordWrap: false },
    })
    expect(next.editorSettings).toMatchObject({ fontSize: 18, wordWrap: false })
    expect(next.settings).toBe(state.settings)
    expect(toPersistedState(next).settings).toEqual(state.settings)
  })
})

describe('workspace order and per-workspace focus memory', () => {
  it('reorders pages without losing identities, numbers, active page or layout ownership', () => {
    let state = createInitialState(HOME)
    const original = state.pages[0]
    const originalOrder = state.pages.map((page) => page.id)
    state = workbenchReducer(state, { type: 'addPage' })
    state = workbenchReducer(state, { type: 'addPage' })
    const [first, second, third] = state.pages
    const activeBefore = state.activePageId
    state = workbenchReducer(state, { type: 'reorderPage', pageId: third.id, toIndex: 0 })
    expect(state.pages.map((page) => page.id)).toEqual([third.id, first.id, second.id])
    expect(state.pages.map((page) => page.workspaceNo)).toEqual([
      third.workspaceNo,
      first.workspaceNo,
      second.workspaceNo,
    ])
    expect(state.activePageId).toBe(activeBefore)
    expect(state.pages[0].layout).toBe(third.layout)
    expect(state.pages[1]).toBe(first)
    expect(state.nextWorkspaceNo).toBe(4)
    expect(state.pages[1].id).toBe(original.id)
    expect(toPersistedState(state).pages.map((page) => page.id)).toEqual(state.pages.map((page) => page.id))

    const same = workbenchReducer(state, { type: 'reorderPage', pageId: third.id, toIndex: 0 })
    expect(same).toBe(state)
    const invalid = workbenchReducer(state, { type: 'reorderPage', pageId: third.id, toIndex: 99 })
    expect(invalid).toBe(state)
    const unknown = workbenchReducer(state, { type: 'reorderPage', pageId: 'missing', toIndex: 1 })
    expect(unknown).toBe(state)
    expect(originalOrder).toEqual([original.id])
  })

  it('remembers focus per workspace at runtime, restores it, and never persists the map', () => {
    let state = createInitialState(HOME)
    const firstPageId = state.pages[0].id
    const [files, editor] = collectPaneIds(state.pages[0].layout)
    state = workbenchReducer(state, { type: 'focusPane', paneId: editor })
    expect(state.pageFocusMemory[firstPageId]).toBe(editor)
    expect(toPersistedState(state)).not.toHaveProperty('pageFocusMemory')
    expect(fromPersistedState(toPersistedState(state)).pageFocusMemory).toEqual({})

    state = workbenchReducer(state, { type: 'addPage' })
    const secondPageId = state.activePageId
    expect(state.pages.find((page) => page.id === secondPageId)?.layout).toBeNull()
    expect(state.focusedPaneId).toBeNull()
    state = workbenchReducer(state, {
      type: 'addLocalWindow',
      kind: 'files',
      pageId: secondPageId,
    })
    const secondFocus = state.focusedPaneId!
    expect(state.pageFocusMemory[secondPageId]).toBe(secondFocus)

    state = workbenchReducer(state, { type: 'setActivePage', pageId: firstPageId })
    expect(state.focusedPaneId).toBe(editor)
    expect(state.pageFocusMemory[firstPageId]).toBe(editor)
    state = workbenchReducer(state, { type: 'focusPane', paneId: files })
    expect(state.focusedPaneId).toBe(files)
    expect(state.pageFocusMemory[firstPageId]).toBe(files)

    state = workbenchReducer(state, { type: 'setActivePage', pageId: secondPageId })
    expect(state.focusedPaneId).toBe(secondFocus)
    expect(state.pageFocusMemory[secondPageId]).toBe(secondFocus)
    expect(selectSafe(state, files)).toBe(files)
  })

  it('drops stale focus entries when closing panes and keeps the active tab unchanged', () => {
    let state = createInitialState(HOME)
    const firstPageId = state.pages[0].id
    const [files] = collectPaneIds(state.pages[0].layout)
    state = workbenchReducer(state, { type: 'focusPane', paneId: files })
    state = workbenchReducer(state, { type: 'closePane', paneId: files })
    expect(state.focusedPaneId).toBeNull()
    expect(state.pageFocusMemory[firstPageId]).toBeUndefined()
    expect(state.activePageId).toBe(firstPageId)
  })

  it('implements + / - fullscreen and collapse with focused-pane semantics', () => {
    let state = createInitialState(HOME)
    const [, editor] = collectPaneIds(state.pages[0].layout)
    state = workbenchReducer(state, { type: 'focusPane', paneId: editor })
    // '+' uses the same toggle as the fullscreen button.
    state = workbenchReducer(state, { type: 'toggleExpand', paneId: editor })
    expect(state.expandedPaneId).toBe(editor)
    state = workbenchReducer(state, { type: 'toggleExpand', paneId: editor })
    expect(state.expandedPaneId).toBeNull()

    // '-' collapses the focused window and exits fullscreen if needed.
    state = workbenchReducer(state, { type: 'toggleExpand', paneId: editor })
    state = workbenchReducer(state, { type: 'toggleCollapsed', paneId: editor })
    expect(state.collapsedPaneIds).toContain(editor)
    expect(state.expandedPaneId).toBeNull()
    expect(state.focusedPaneId).toBe(editor)
    // Fullscreen is unavailable while collapsed; '-' is also a no-op.
    expect(workbenchReducer(state, { type: 'toggleExpand', paneId: editor })).toBe(state)

    // Directional navigation can leave fullscreen and focus a different pane.
    state = workbenchReducer(state, { type: 'toggleCollapsed', paneId: editor })
    state = workbenchReducer(state, { type: 'toggleExpand', paneId: editor })
    const files = collectPaneIds(state.pages[0].layout)[0]
    const moved = workbenchReducer(state, {
      type: 'focusPane',
      paneId: files,
      clearExpanded: true,
    })
    expect(moved.focusedPaneId).toBe(files)
    expect(moved.expandedPaneId).toBeNull()
  })

  it('applies the global hidden-file default only to new file windows', () => {
    let state = createInitialState(HOME)
    state = workbenchReducer(state, {
      type: 'setWorkbenchSettings',
      settings: {
        ...state.settings,
        files: { showHiddenByDefault: true },
      },
    })
    const existingFiles = collectPaneIds(state.pages[0].layout)[0]
    const existingApp = state.apps[state.panes[existingFiles].appId]
    expect(existingApp).toMatchObject({ kind: 'files', showHidden: false })

    state = workbenchReducer(state, { type: 'addLocalWindow', kind: 'files' })
    const newPane = state.panes[state.focusedPaneId!]
    expect(state.apps[newPane.appId]).toMatchObject({ kind: 'files', showHidden: true })
    state = workbenchReducer(state, {
      type: 'createWindow',
      spec: { kind: 'files', fileRoot: '/tmp/explicit', showHidden: false },
    })
    const explicitPane = state.panes[state.focusedPaneId!]
    expect(state.apps[explicitPane.appId]).toMatchObject({ kind: 'files', showHidden: false })
  })
})

function selectSafe(state: WorkbenchState, paneId: string): string | null {
  return Object.values(state.panes).some((pane) => pane.id === paneId) ? paneId : null
}
