import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useSyncExternalStore,
  type Dispatch,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import type { WorkbenchAction } from '../state/workbench'
import type { BlankTailTarget, WorkbenchState } from '../../../shared/types'
import type { WorkbenchController } from '../../workbenchController'

export interface WorkbenchContextValue {
  /** Host home directory, used to abbreviate paths as `~/...` and resolve input. */
  home: string
  dispatch: Dispatch<WorkbenchAction>
  controller: WorkbenchController
  /** Authorized renderer for the session-scoped child declared on our main entry. */
  renderSession?: (owner?: Record<string, unknown>) => any
  /** DSH's SessionProvider, present because the main entry declares a session child. */
  SessionProvider?: any
  /** DSH live stores, consumed with narrow per-component selectors. */
  useSessions?: (selector: (value: any) => any, equalityFn?: any) => any
  useWorkspaces?: (selector: (value: any) => any, equalityFn?: any) => any
  useTheme?: (selector: (value: any) => any, equalityFn?: any) => any
  /** Begin a pointer-driven tiling drag from a window title bar. */
  beginWindowDrag: (paneId: string, event: ReactPointerEvent<HTMLElement>) => void
  /** Confirm dirty documents/terminals, then close a window immediately. */
  requestClosePane: (paneId: string) => void
  /** Open the unified new-window dialog, optionally anchored to a pane or blank tail. */
  openNewWindowDialog: (
    anchorPaneId?: string | null,
    blankTail?: BlankTailTarget | null,
  ) => void
  /** Enter/leave inline window-title editing. */
  beginRenameWindow: (paneId: string) => void
  finishRenameWindow: (paneId: string, title: string | null) => void
}

export const WorkbenchContext = createContext<WorkbenchContextValue | null>(null)

export function useWorkbench(): WorkbenchContextValue {
  const context = useContext(WorkbenchContext)
  if (!context) throw new Error('useWorkbench must be used inside WorkbenchContext.Provider')
  return context
}

/** Volatile chrome state kept apart so renaming never rerenders DSH content. */
export interface WorkbenchUiContextValue {
  renamingPaneId: string | null
}

export const WorkbenchUiContext = createContext<WorkbenchUiContextValue | null>(null)

export function useWorkbenchUi(): WorkbenchUiContextValue {
  const context = useContext(WorkbenchUiContext)
  if (!context) throw new Error('useWorkbenchUi must be used inside WorkbenchUiContext.Provider')
  return context
}

interface SelectionCache<T> {
  state: WorkbenchState | null
  selector: ((state: WorkbenchState) => T) | null
  value: T
  ready: boolean
}

/**
 * Subscribe to one derived slice of the controller state. The controller
 * publishes whole immutable snapshots (including transient save flags and
 * unrelated documents); a selected hook only rerenders its own component
 * when its slice changes. Heavy DSH transcripts underneath must never be
 * reconciled for an unrelated focus, rename, save or draft update.
 */
export function useWorkbenchState<T>(
  selector: (state: WorkbenchState) => T,
  isEqual: (left: T, right: T) => boolean = Object.is,
): T {
  const { controller } = useWorkbench()
  const selectorRef = useRef(selector)
  selectorRef.current = selector
  const equalRef = useRef(isEqual)
  equalRef.current = isEqual
  const cacheRef = useRef<SelectionCache<T>>({
    state: null,
    selector: null,
    value: undefined as T,
    ready: false,
  })
  const getSelection = useCallback((): T => {
    const state = controller.getSnapshot().state
    const currentSelector = selectorRef.current
    const cache = cacheRef.current
    if (cache.ready && cache.state === state && cache.selector === currentSelector) {
      return cache.value
    }
    const value = state ? currentSelector(state) : (undefined as T)
    if (cache.ready && equalRef.current(cache.value, value)) {
      cache.state = state
      cache.selector = currentSelector
      return cache.value
    }
    cache.state = state
    cache.selector = currentSelector
    cache.value = value
    cache.ready = true
    return value
  }, [controller])
  return useSyncExternalStore(controller.subscribe, getSelection, getSelection)
}

const NO_STORE_HOOK = (_selector: (value: any) => any): any => undefined

/** Subscribe only inside terminal panes that actually render a themed canvas. */
export function useWorkbenchTheme(): unknown {
  const { useTheme } = useWorkbench()
  const readTheme = useTheme ?? NO_STORE_HOOK
  return readTheme((value: any) => value)
}
