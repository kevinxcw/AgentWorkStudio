import { createContext, useContext, type Dispatch } from 'react'
import type { WorkbenchAction } from '../state/workbench'
import type { WorkbenchState } from '../../../shared/types'

export interface WorkbenchContextValue {
  state: WorkbenchState
  dispatch: Dispatch<WorkbenchAction>
}

export const WorkbenchContext = createContext<WorkbenchContextValue | null>(null)

export function useWorkbench(): WorkbenchContextValue {
  const context = useContext(WorkbenchContext)
  if (!context) throw new Error('useWorkbench must be used inside WorkbenchContext.Provider')
  return context
}
