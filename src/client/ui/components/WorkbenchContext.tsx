import { createContext, useContext, type Dispatch, type PointerEvent as ReactPointerEvent } from 'react'
import type { WorkbenchAction } from '../state/workbench'
import type { WorkbenchState } from '../../../shared/types'
import type { WorkbenchController } from '../../workbenchController'

export interface WorkbenchContextValue {
  state: WorkbenchState
  dispatch: Dispatch<WorkbenchAction>
  controller: WorkbenchController
  /** Authorized renderer for the session-scoped child declared on our main entry. */
  renderSession?: (owner?: Record<string, unknown>) => any
  /** DSH's SessionProvider, present because the main entry declares a session child. */
  SessionProvider?: any
  /** Current DSH session summaries, used for live window/pane titles. */
  sessions?: any
  /** Opaque DSH theme snapshot; its identity changes when tokens/scheme change. */
  theme?: unknown
  /** Begin a pointer-driven tiling drag from a window title bar. */
  beginWindowDrag: (paneId: string, event: ReactPointerEvent<HTMLElement>) => void
}

export const WorkbenchContext = createContext<WorkbenchContextValue | null>(null)

export function useWorkbench(): WorkbenchContextValue {
  const context = useContext(WorkbenchContext)
  if (!context) throw new Error('useWorkbench must be used inside WorkbenchContext.Provider')
  return context
}
