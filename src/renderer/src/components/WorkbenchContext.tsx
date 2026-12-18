import { createContext, useContext, type Dispatch } from 'react'
import type { WorkbenchAction } from '../state/workbench'
import type { DshCatalog, WorkbenchState } from '../../../shared/types'

export type DshConnectionPhase =
  | 'idle'
  | 'checking'
  | 'starting'
  | 'connected'
  | 'needs-auth'
  | 'offline'
  | 'error'

export type DshConnectionSource = 'env' | 'manual' | 'managed'

export interface DshConnectionInfo {
  phase: DshConnectionPhase
  url: string | null
  source: DshConnectionSource | null
  message: string | null
}

export interface WorkbenchContextValue {
  state: WorkbenchState
  dispatch: Dispatch<WorkbenchAction>
  /** Effective DSH Web URL: user configuration first, then WORKBENCH_DSH_URL. */
  dshUrl: string | null
  dshConnection: DshConnectionInfo
  catalog: DshCatalog | null
  catalogLoading: boolean
  catalogError: string | null
  refreshCatalog: () => void
  openDshDialog: () => void
}

export const WorkbenchContext = createContext<WorkbenchContextValue | null>(null)

export function useWorkbench(): WorkbenchContextValue {
  const context = useContext(WorkbenchContext)
  if (!context) throw new Error('useWorkbench must be used inside WorkbenchContext.Provider')
  return context
}
