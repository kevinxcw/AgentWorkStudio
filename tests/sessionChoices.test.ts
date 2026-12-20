import { describe, expect, it } from 'vitest'
import {
  buildSessionChoiceGroups,
  isHiddenSessionOrigin,
  pickerSessionSignature,
  sessionChoiceTitle,
  type PickerSessionList,
  type PickerSessionSummary,
  type PickerWorkspaceSnapshot,
} from '../src/client/ui/state/sessionChoices'

const list: PickerSessionList = {
  ids: [
    'beta',
    'subagent-child',
    'alpha',
    'side-chat',
    'pinned',
    'archived',
    'blank-new',
    'loose-b',
    'loose-a',
  ],
  byId: {
    alpha: { displayTitle: 'Alpha Session', updatedAt: 100 },
    beta: { title: '  Beta Session  ', updatedAt: 300 },
    pinned: { displayTitle: 'Pinned Session', updatedAt: 50 },
    archived: { displayTitle: 'Archived Session', updatedAt: 900 },
    'blank-new': { displayTitle: 'AgentWorkStudio', blank: true, updatedAt: 800 },
    'subagent-child': {
      displayTitle: 'Child of Beta',
      origin: 'subagent',
      updatedAt: 999,
    },
    'side-chat': {
      displayTitle: 'Side chat',
      origin: 'side',
      updatedAt: 998,
    },
    'loose-b': { updatedAt: 200 },
    'loose-a': { updatedAt: 200 },
  },
}

const workspaces: PickerWorkspaceSnapshot = {
  items: [
    {
      workspaceId: 'workspace-b',
      title: 'Beta workspace',
      path: '/work/beta',
      sessionIds: ['subagent-child', 'beta', 'pinned', 'side-chat', 'archived', 'blank-new'],
    },
    {
      workspaceId: 'workspace-a',
      title: '  ',
      path: '/work/alpha/',
      sessionIds: ['alpha', 'unknown-session'],
    },
    {
      workspaceId: 'workspace-hidden-only',
      title: 'Only hidden',
      sessionIds: ['subagent-child', 'side-chat'],
    },
  ],
  pinnedSessionIds: ['pinned', 'side-chat'],
  archivedSessionIds: ['archived'],
}

describe('new-window Session choices', () => {
  it('hides subagent and side origins while keeping ordinary Sessions', () => {
    expect(isHiddenSessionOrigin({ origin: 'subagent' })).toBe(true)
    expect(isHiddenSessionOrigin({ origin: 'side' })).toBe(true)
    expect(isHiddenSessionOrigin({ origin: 'main' })).toBe(false)
    expect(isHiddenSessionOrigin({})).toBe(false)
    const ids = buildSessionChoiceGroups(list, workspaces).flatMap((group) =>
      group.sessions.map((session) => session.id),
    )
    expect(ids).not.toContain('subagent-child')
    expect(ids).not.toContain('side-chat')
    expect(ids).not.toContain('archived')
    expect(ids).not.toContain('blank-new')
    expect(ids).toContain('alpha')
    expect(ids).toContain('beta')
    expect(ids).toContain('pinned')
  })

  it('keeps Workspace order, hides empty groups, and leads each group with pins then recency', () => {
    const groups = buildSessionChoiceGroups(list, workspaces)
    expect(groups).toMatchObject([
      {
        key: 'workspace:workspace-b',
        workspaceId: 'workspace-b',
        title: 'Beta workspace',
        path: '/work/beta',
        sessions: [
          { id: 'pinned', title: 'Pinned Session' },
          { id: 'beta', title: 'Beta Session' },
        ],
      },
      {
        key: 'workspace:workspace-a',
        workspaceId: 'workspace-a',
        title: 'alpha',
        path: '/work/alpha/',
        sessions: [{ id: 'alpha', title: 'Alpha Session' }],
      },
      {
        key: 'ungrouped:ungrouped',
        title: '未分组',
        sessions: [
          { id: 'loose-a', title: 'loose-a' },
          { id: 'loose-b', title: 'loose-b' },
        ],
      },
    ])
    expect(groups.some((group) => group.workspaceId === 'workspace-hidden-only')).toBe(false)
  })

  it('falls back to the ungrouped bucket before Workspace rows arrive', () => {
    const groups = buildSessionChoiceGroups(list, {
      items: [],
      archivedSessionIds: ['archived'],
    })
    expect(groups).toHaveLength(1)
    expect(groups[0].title).toBe('未分组')
    expect(groups[0].sessions.map((session) => session.id)).toEqual([
      'beta',
      'loose-a',
      'loose-b',
      'alpha',
      'pinned',
    ])
    expect(sessionChoiceTitle({ displayTitle: '  Shown  ', title: 'raw' }, 'id')).toBe('Shown')
    expect(sessionChoiceTitle({ title: '  Title  ' }, 'id')).toBe('Title')
    expect(sessionChoiceTitle({ displayTitle: '   ' }, 'fallback-id')).toBe('fallback-id')
  })

  it('keeps the open picker subscription stable across stream-only summary changes', () => {
    const initial = pickerSessionSignature(list)
    const streamed = {
      ...list,
      ids: [...(list.ids ?? [])].reverse(),
      byId: {
        ...list.byId,
        beta: {
          ...list.byId?.beta,
          updatedAt: 9999,
          usage: { tokens: 123456 },
        } as PickerSessionSummary,
      },
    }
    expect(pickerSessionSignature(streamed)).toBe(initial)
    const renamed = {
      ...list,
      byId: {
        ...list.byId,
        beta: { ...list.byId?.beta, displayTitle: 'Renamed Session' },
      },
    }
    expect(pickerSessionSignature(renamed)).not.toBe(initial)
  })
})
