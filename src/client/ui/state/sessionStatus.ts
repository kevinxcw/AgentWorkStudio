import type { WorkbenchState } from '../../../shared/types'
import { collectPaneIds } from './layout'

/** DSH `StateDot` names used by the built-in Session rows. */
export type WorkspaceSessionState = 'warning' | 'ongoing' | 'done' | 'error'

/** The shape this plugin reads from DSH's `useSessionStatus` snapshot. */
export interface SessionStatusValue {
  readonly running?: boolean
  readonly pendingInteraction?: { readonly kind?: string } | undefined
  readonly completionUnread?: boolean
  readonly completionFailed?: boolean
}

/** The shape needed from DSH's live Session list, including subagent activity. */
export interface SessionListView {
  readonly byId?: Readonly<Record<string, { readonly running?: boolean } | undefined>>
  readonly projectionsBySession?: Readonly<Record<string, {
    readonly values?: {
      readonly subagentCatalog?: readonly { readonly id: string }[] | undefined
    }
  } | undefined>>
}

export interface WorkspaceSessionStatus {
  readonly state: WorkspaceSessionState
  readonly count: number
  readonly label: string
}

/** The three pending-interaction kinds DSH's built-in Session rows display. */
export function isVisiblePendingInteraction(kind: string | undefined): boolean {
  return kind === 'approval' || kind === 'plan-review' || kind === 'question'
}

/**
 * Session windows belonging to one workbench workspace. Only real Session
 * windows count: files, editors, terminals and DSH terminal tabs do not.
 */
export function sessionIdsForPage(state: WorkbenchState, pageId: string): string[] {
  const page = state.pages.find((candidate) => candidate.id === pageId)
  if (!page?.layout) return []
  const ids: string[] = []
  const seen = new Set<string>()
  for (const paneId of collectPaneIds(page.layout)) {
    const pane = state.panes[paneId]
    const app = pane ? state.apps[pane.appId] : undefined
    if (app?.kind !== 'session' || !app.sessionId || seen.has(app.sessionId)) continue
    seen.add(app.sessionId)
    ids.push(app.sessionId)
  }
  return ids
}

function runningSubagentCount(
  parentId: string,
  statuses: ReadonlyMap<string, SessionStatusValue> | undefined,
  sessions: SessionListView | undefined,
): number {
  const catalog = sessions?.projectionsBySession?.[parentId]?.values?.subagentCatalog
  if (!catalog?.length) return 0
  let count = 0
  for (const child of catalog) {
    if ((statuses?.get(child.id)?.running ?? sessions?.byId?.[child.id]?.running) === true) count++
  }
  return count
}

/**
 * The strongest Session presentation in one workspace, using DSH's own order:
 * pending interaction, live work (including running subagents), then unread
 * completions. A failed unread completion is an error, never a success dot.
 */
export function deriveWorkspaceSessionStatus(
  sessionIds: readonly string[],
  statuses: ReadonlyMap<string, SessionStatusValue> | undefined,
  sessions?: SessionListView,
): WorkspaceSessionStatus | null {
  let pending = 0
  let ongoing = 0
  let failed = 0
  let completed = 0

  for (const sessionId of sessionIds) {
    const status = statuses?.get(sessionId)
    if (isVisiblePendingInteraction(status?.pendingInteraction?.kind)) {
      pending++
      continue
    }
    const running = status?.running ?? sessions?.byId?.[sessionId]?.running
    if (running === true || runningSubagentCount(sessionId, statuses, sessions) > 0) {
      ongoing++
      continue
    }
    if (status?.completionUnread !== true) continue
    if (status.completionFailed === true) failed++
    else completed++
  }

  if (pending > 0) {
    return { state: 'warning', count: pending, label: `${pending} 个会话等待批准、计划确认或回答` }
  }
  if (ongoing > 0) {
    return { state: 'ongoing', count: ongoing, label: `${ongoing} 个会话或子代理正在工作` }
  }
  if (failed > 0) {
    return { state: 'error', count: failed, label: `${failed} 个会话最近一次完成失败，等待查看` }
  }
  if (completed > 0) {
    return { state: 'done', count: completed, label: `${completed} 个会话已完成，等待查看` }
  }
  return null
}
