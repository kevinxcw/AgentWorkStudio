/**
 * Pure projection of DSH's Session list into the new-window picker's
 * workspace groups. DSH's sidebar owns navigation, permissions, archiving and
 * drag ordering; this helper only mirrors its visible grouping rules:
 *
 * - subagent and side-origin conversations never appear as picker choices;
 * - archived conversations and blank placeholders stay hidden, as in DSH's
 *   default sidebar view (New Session mode owns blank creation);
 * - Workspaces stay in DSH's authoritative order;
 * - pinned Sessions lead their Workspace, then Sessions follow recency;
 * - Sessions outside every Workspace collect under "未分组".
 */

export interface PickerSessionSummary {
  displayTitle?: string
  title?: string
  origin?: string
  cwd?: string
  updatedAt?: number
  blank?: boolean
}

export interface PickerSessionList {
  ids?: readonly string[]
  byId?: Readonly<Record<string, PickerSessionSummary | undefined>>
}

export interface PickerWorkspace {
  workspaceId: string
  title?: string
  path?: string
  sessionIds?: readonly string[]
}

export interface PickerWorkspaceSnapshot {
  items?: readonly PickerWorkspace[]
  pinnedSessionIds?: readonly string[]
  archivedSessionIds?: readonly string[]
}

export interface SessionChoice {
  id: string
  title: string
}

export interface SessionChoiceGroup {
  key: string
  workspaceId?: string
  title: string
  path?: string
  sessions: SessionChoice[]
}

export const UNGROUPED_SESSION_GROUP_KEY = 'ungrouped'

/** DSH's hidden navigation origins: subagent children and right-side chats. */
export function isHiddenSessionOrigin(summary: PickerSessionSummary | undefined): boolean {
  return summary?.origin === 'subagent' || summary?.origin === 'side'
}

export function sessionChoiceTitle(
  summary: PickerSessionSummary | undefined,
  id: string,
): string {
  const title = summary?.displayTitle ?? summary?.title
  return typeof title === 'string' && title.trim() ? title.trim() : id
}

/**
 * Stable primitive projection of only the Session fields the picker shows.
 * Streaming updates mutate token counts/usage continuously; those snapshots
 * must not rerender an open dialog unless a visible choice actually changed.
 */
export function pickerSessionSignature(list: PickerSessionList | undefined): string {
  const ids = Array.isArray(list?.ids) ? [...list.ids].sort() : []
  const summaries = list?.byId ?? {}
  let signature = ''
  for (const id of ids) {
    const summary = summaries[id]
    signature += `${id}\u001f${JSON.stringify([
      summary?.displayTitle,
      summary?.title,
      summary?.origin,
      summary?.cwd,
      summary?.blank,
    ])}\u001e`
  }
  return signature
}

export function workspaceChoiceTitle(workspace: PickerWorkspace): string {
  const title = workspace.title?.trim()
  if (title) return title
  const cleaned = workspace.path?.replace(/[\\/]+$/, '')
  const base = cleaned?.split(/[\\/]/).pop()?.trim()
  return base || '未命名工作区'
}

function recencyRank(summary: PickerSessionSummary | undefined): number {
  return typeof summary?.updatedAt === 'number' && Number.isFinite(summary.updatedAt)
    ? summary.updatedAt
    : Number.NEGATIVE_INFINITY
}

export function buildSessionChoiceGroups(
  list: PickerSessionList | undefined,
  workspaceSnapshot: PickerWorkspaceSnapshot | undefined,
): SessionChoiceGroup[] {
  const summaries = list?.byId ?? {}
  const ids = Array.isArray(list?.ids) ? list.ids : []
  const archived = new Set(
    Array.isArray(workspaceSnapshot?.archivedSessionIds) ? workspaceSnapshot.archivedSessionIds : [],
  )
  const visible = new Map<string, PickerSessionSummary>()
  for (const id of ids) {
    if (visible.has(id)) continue
    const summary = summaries[id]
    if (!summary || isHiddenSessionOrigin(summary) || summary.blank || archived.has(id)) continue
    visible.set(id, summary)
  }

  // DSH's default sidebar order: pinned Sessions lead, then latest updated.
  // Session id is the deterministic tie-break used by orderByRecency.
  const byRecency = [...visible.keys()].sort((a, b) => {
    const first = recencyRank(visible.get(a))
    const second = recencyRank(visible.get(b))
    if (first !== second) return second - first
    return a < b ? -1 : a > b ? 1 : 0
  })
  const pinned = new Set(
    (Array.isArray(workspaceSnapshot?.pinnedSessionIds) ? workspaceSnapshot.pinnedSessionIds : [])
      .filter((id) => visible.has(id)),
  )
  const orderedIds = [
    ...byRecency.filter((id) => pinned.has(id)),
    ...byRecency.filter((id) => !pinned.has(id)),
  ]

  const groups: SessionChoiceGroup[] = []
  const placed = new Set<string>()
  const workspaces = Array.isArray(workspaceSnapshot?.items) ? workspaceSnapshot.items : []

  for (const workspace of workspaces) {
    if (!workspace || typeof workspace.workspaceId !== 'string' || !workspace.workspaceId) continue
    const members = new Set<string>()
    for (const id of Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []) {
      if (visible.has(id) && !placed.has(id)) members.add(id)
    }
    if (members.size === 0) continue
    const sessions = orderedIds
      .filter((id) => members.has(id))
      .map((id) => ({ id, title: sessionChoiceTitle(visible.get(id), id) }))
    for (const id of members) placed.add(id)
    groups.push({
      key: `workspace:${workspace.workspaceId}`,
      workspaceId: workspace.workspaceId,
      title: workspaceChoiceTitle(workspace),
      ...(workspace.path ? { path: workspace.path } : {}),
      sessions,
    })
  }

  const strayIds = orderedIds.filter((id) => !placed.has(id))
  if (strayIds.length > 0) {
    groups.push({
      key: `ungrouped:${UNGROUPED_SESSION_GROUP_KEY}`,
      title: '未分组',
      sessions: strayIds.map((id) => ({ id, title: sessionChoiceTitle(visible.get(id), id) })),
    })
  }
  return groups
}
