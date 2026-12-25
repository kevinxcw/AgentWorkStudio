import { historyField } from '@codemirror/commands'
import { EditorState, type Extension } from '@codemirror/state'
import { registerPaneRuntimeCleanup } from './paneRuntimeRegistry'

interface ParkedEditorState {
  path: string
  /** CodeMirror's documented JSON shape, including historyField undo/redo. */
  json: unknown
  scrollTop: number
}

const parked = new Map<string, ParkedEditorState>()
const tracked = new Set<string>()

export interface RestoredEditorState {
  state: EditorState
  scrollTop: number
}

/**
 * Preserve CodeMirror's complete EditorState (doc, selection, history field,
 * etc.) while its DOM/EditorView is disposed. The JSON stays in memory only.
 */
export function parkEditorState(
  paneId: string,
  path: string,
  state: EditorState,
  scrollTop: number,
): void {
  parked.set(paneId, {
    path,
    json: state.toJSON({ history: historyField }),
    scrollTop: Math.max(0, scrollTop),
  })
  if (!tracked.has(paneId)) {
    tracked.add(paneId)
    registerPaneRuntimeCleanup(paneId, () => {
      tracked.delete(paneId)
      discardParkedEditorState(paneId)
    })
  }
}

/**
 * Recreate a fresh EditorState with the current extensions while restoring the
 * saved document, selection and undo history. Returns null for another path so
 * switching documents cannot resurrect an unrelated undo stack.
 */
export function restoreParkedEditorState(
  paneId: string,
  path: string,
  extensions: Extension[],
): RestoredEditorState | null {
  const saved = parked.get(paneId)
  if (!saved) return null
  parked.delete(paneId)
  if (saved.path !== path) return null
  try {
    const state = EditorState.fromJSON(
      saved.json,
      { extensions },
      { history: historyField },
    )
    return { state, scrollTop: saved.scrollTop }
  } catch {
    return null
  }
}

export function discardParkedEditorState(paneId: string): void {
  parked.delete(paneId)
}

export function hasParkedEditorState(paneId: string): boolean {
  return parked.has(paneId)
}

/** Test/diagnostic helper; production lifecycle uses runtimeRegistry cleanup. */
export function clearParkedEditorStates(): void {
  parked.clear()
  tracked.clear()
}
