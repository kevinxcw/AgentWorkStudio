import { useMemo } from 'react'
import type { WorkspaceSessionState } from '../state/sessionStatus'
import {
  deriveWorkspaceSessionStatus,
  sessionIdsForPage,
} from '../state/sessionStatus'
import { useWorkbench, useWorkbenchState } from './WorkbenchContext'

const NO_STORE_HOOK = (_selector: (value: any) => any): any => undefined
const EMPTY_SESSION_IDS: readonly string[] = []

/**
 * A small workspace-title projection of DSH's shared Session status table.
 * It owns the subscription so transcript-sized siblings never rerender for a
 * status change, and writes no workbench state of its own.
 */
export function WorkspaceSessionStatusIndicator({
  pageId,
  useSessionStatus,
}: {
  pageId: string
  useSessionStatus?: (selector: (value: any) => any) => any
}) {
  const { useSessions } = useWorkbench()
  const sessionKey = useWorkbenchState((state) => sessionIdsForPage(state, pageId).join('\u0000'))
  const sessionIds = useMemo(
    () => (sessionKey ? sessionKey.split('\u0000') : EMPTY_SESSION_IDS),
    [sessionKey],
  )
  const readStatuses = useSessionStatus ?? NO_STORE_HOOK
  const readSessions = useSessions ?? NO_STORE_HOOK
  const statuses = readStatuses((value: any) => value)
  const sessions = readSessions((value: any) => value)
  const indicator = useMemo(
    () => deriveWorkspaceSessionStatus(sessionIds, statuses, sessions),
    [sessionIds, statuses, sessions],
  )
  if (!indicator) return null
  const labelId = `aws-workspace-session-status-${pageId}`
  return (
    <span
      className="workspace-session-status"
      data-testid={`workspace-session-status-${pageId}`}
      data-status={indicator.state}
      title={indicator.label}
    >
      <SessionStateDot state={indicator.state} />
      <span className="visually-hidden" id={labelId}>{indicator.label}</span>
    </span>
  )
}

export function workspaceSessionStatusLabelId(pageId: string): string {
  return `aws-workspace-session-status-${pageId}`
}

/** DSH's StateDot geometry, painted with DSH's own live semantic tokens. */
export function SessionStateDot({
  state,
}: {
  state: WorkspaceSessionState | 'idle'
}) {
  if (state === 'ongoing') {
    return (
      <span className="session-state-spinner" data-state="ongoing" aria-hidden="true">
        <span className="session-state-spinner-track" />
        <span className="session-state-spinner-rotor">
          <span className="session-state-spinner-clip" data-side="left">
            <span className="session-state-spinner-arc" />
          </span>
          <span className="session-state-spinner-clip" data-side="right">
            <span className="session-state-spinner-arc" />
          </span>
        </span>
      </span>
    )
  }
  return (
    <span
      className="session-state-dot"
      data-state={state}
      aria-hidden="true"
    />
  )
}
