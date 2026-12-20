import { createContext, useContext, type Dispatch, type PointerEvent as ReactPointerEvent } from 'react'
import type { WorkbenchAction } from '../state/workbench'
import type { BlankTailTarget, WorkbenchState } from '../../../shared/types'
import type { WorkbenchController } from '../../workbenchController'

export interface WorkbenchContextValue {
  state: WorkbenchState
  /** Host home directory, used to abbreviate paths as `~/...` and resolve input. */
  home: string
  dispatch: Dispatch<WorkbenchAction>
  controller: WorkbenchController
  /** Authorized renderer for the session-scoped child declared on our main entry. */
  renderSession?: (owner?: Record<string, unknown>) => any
  /** DSH's SessionProvider, present because the main entry declares a session child. */
  SessionProvider?: any
  /** Current DSH session summaries, used for live window/pane titles. */
  sessions?: any
  /** DSH's authoritative Workspace rows; groups Sessions in the new-window picker. */
  workspaces?: any
  /** Opaque DSH theme snapshot; its identity changes when tokens/scheme change. */
  theme?: unknown
  /** Begin a pointer-driven tiling drag from a window title bar. */
  beginWindowDrag: (paneId: string, event: ReactPointerEvent<HTMLElement>) => void
  /** Confirm dirty documents/terminals, animate, then close a window. */
  requestClosePane: (paneId: string) => void
  /** Open the unified new-window dialog, optionally anchored to a pane or blank tail. */
  openNewWindowDialog: (
    anchorPaneId?: string | null,
    blankTail?: BlankTailTarget | null,
  ) => void
  /** Enter/leave inline window-title editing. */
  beginRenameWindow: (paneId: string) => void
  finishRenameWindow: (paneId: string, title: string | null) => void
  renamingPaneId: string | null
  /** Windows currently playing their close transition. */
  closingPaneIds: ReadonlySet<string>
  /** One-shot visual origin captured from a drag preview for the FLIP transition. */
  takeLayoutOrigin: (paneId: string) => { left: number; top: number; width: number; height: number } | undefined
}

export const WorkbenchContext = createContext<WorkbenchContextValue | null>(null)

export function useWorkbench(): WorkbenchContextValue {
  const context = useContext(WorkbenchContext)
  if (!context) throw new Error('useWorkbench must be used inside WorkbenchContext.Provider')
  return context
}
