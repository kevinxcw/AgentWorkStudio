import { afterEach, describe, expect, it } from 'vitest'
import { history, redo, undo } from '@codemirror/commands'
import { EditorState, Transaction } from '@codemirror/state'
import {
  clearParkedEditorStates,
  discardParkedEditorState,
  hasParkedEditorState,
  parkEditorState,
  restoreParkedEditorState,
} from '../src/client/ui/runtime/editorPark'
import {
  disposePaneRuntimes,
  registerPaneRuntimeCleanup,
  retainPaneRuntimes,
} from '../src/client/ui/runtime/paneRuntimeRegistry'

afterEach(() => {
  clearParkedEditorStates()
  disposePaneRuntimes('editor-test')
})

function editedState(): EditorState {
  let state = EditorState.create({ doc: 'hello', extensions: [history()] })
  state = state.update({
    changes: { from: 5, insert: ' world' },
    annotations: Transaction.userEvent.of('input.type'),
  }).state
  return state
}

function runCommand(
  command: (target: { state: EditorState; dispatch: (tr: Transaction) => void }) => boolean,
  state: EditorState,
): { state: EditorState; handled: boolean } {
  let next = state
  const handled = command({
    state,
    dispatch: (transaction) => {
      next = transaction.state
    },
  })
  return { state: next, handled }
}

describe('parked CodeMirror state', () => {
  it('restores document, selection, scroll and the full undo/redo history', () => {
    const state = editedState()
    parkEditorState('editor-test', '/notes.md', state, 143)
    expect(hasParkedEditorState('editor-test')).toBe(true)

    const restored = restoreParkedEditorState('editor-test', '/notes.md', [history()])
    expect(restored).not.toBeNull()
    expect(restored?.scrollTop).toBe(143)
    expect(restored?.state.doc.toString()).toBe('hello world')
    expect(restored?.state.selection.main).toMatchObject(state.selection.main)
    expect(hasParkedEditorState('editor-test')).toBe(false)

    const undone = runCommand(undo as never, restored!.state)
    expect(undone.handled).toBe(true)
    expect(undone.state.doc.toString()).toBe('hello')
    const redone = runCommand(redo as never, undone.state)
    expect(redone.handled).toBe(true)
    expect(redone.state.doc.toString()).toBe('hello world')
  })

  it('survives more than one edit and groups the history in the recreated state', () => {
    let state = EditorState.create({ doc: 'a', extensions: [history()] })
    state = state.update({
      changes: { from: 1, insert: 'b' },
      annotations: Transaction.userEvent.of('input.type'),
    }).state
    state = state.update({
      changes: { from: 2, insert: 'c' },
      annotations: Transaction.userEvent.of('input.type'),
    }).state
    parkEditorState('editor-test', '/chain.txt', state, 0)
    const restored = restoreParkedEditorState('editor-test', '/chain.txt', [history()])!
    expect(restored.state.doc.toString()).toBe('abc')
    const undoOne = runCommand(undo as never, restored.state)
    expect(['ab', 'a']).toContain(undoOne.state.doc.toString())
    const redoOne = runCommand(redo as never, undoOne.state)
    expect(redoOne.state.doc.toString()).toBe('abc')
  })

  it('never revives history under another document path', () => {
    parkEditorState('editor-test', '/one.md', editedState(), 0)
    expect(restoreParkedEditorState('editor-test', '/two.md', [history()])).toBeNull()
    expect(hasParkedEditorState('editor-test')).toBe(false)
  })

  it('retires memory when a pane runtime cleanup runs', () => {
    parkEditorState('editor-test', '/one.md', editedState(), 0)
    retainPaneRuntimes(new Set(['other-pane']))
    expect(hasParkedEditorState('editor-test')).toBe(false)
  })

  it('keeps registered pane cleanups scoped to retained pane identities', () => {
    let cleaned = 0
    registerPaneRuntimeCleanup('editor-test', () => {
      cleaned += 1
    })
    expect(cleaned).toBe(0)
    retainPaneRuntimes(new Set(['editor-test']))
    expect(cleaned).toBe(0)
    retainPaneRuntimes(new Set())
    expect(cleaned).toBe(1)
    discardParkedEditorState('editor-test')
  })
})
