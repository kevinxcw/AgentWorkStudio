import { describe, expect, it } from 'vitest'
import {
  deriveWorkspaceSessionStatus,
  isVisiblePendingInteraction,
  sessionIdsForPage,
  type SessionStatusValue,
} from '../src/client/ui/state/sessionStatus'
import { createInitialState } from '../src/client/ui/state/workbench'

function statuses(entries: Array<[string, SessionStatusValue]>): Map<string, SessionStatusValue> {
  return new Map(entries)
}

describe('workspace Session status projection', () => {
  it('collects only real Session windows in the page, deduplicated', () => {
    const state = createInitialState('/tmp/project')
    state.pages = [
      {
        id: 'one',
        workspaceNo: 1,
        name: 'One',
        layout: {
          type: 'split',
          id: 'split-one',
          direction: 'row',
          ratio: 0.5,
          first: { type: 'pane', paneId: 'pane-a' },
          second: {
            type: 'split',
            id: 'split-two',
            direction: 'column',
            ratio: 0.5,
            first: { type: 'pane', paneId: 'pane-a-duplicate' },
            second: { type: 'pane', paneId: 'pane-terminal' },
          },
        },
      },
      {
        id: 'two',
        workspaceNo: 2,
        name: 'Two',
        layout: {
          type: 'split',
          id: 'split-three',
          direction: 'row',
          ratio: 0.5,
          first: { type: 'pane', paneId: 'pane-files' },
          second: { type: 'pane', paneId: 'pane-child' },
        },
      },
      { id: 'empty', workspaceNo: 3, name: 'Empty', layout: null },
    ]
    state.panes = {
      'pane-a': { id: 'pane-a', appId: 'app-a' },
      'pane-a-duplicate': { id: 'pane-a-duplicate', appId: 'app-a-copy' },
      'pane-terminal': { id: 'pane-terminal', appId: 'app-terminal' },
      'pane-files': { id: 'pane-files', appId: 'app-files' },
      'pane-child': { id: 'pane-child', appId: 'app-child' },
    }
    state.apps = {
      'app-a': { id: 'app-a', kind: 'session', sessionId: 'session-a' },
      'app-a-copy': { id: 'app-a-copy', kind: 'session', sessionId: 'session-a' },
      'app-terminal': { id: 'app-terminal', kind: 'dsh-terminal', sessionId: 'session-a' },
      'app-files': { id: 'app-files', kind: 'files', fileRoot: '/tmp/project' },
      'app-child': {
        id: 'app-child',
        kind: 'session',
        sessionId: 'child',
        sessionParentId: 'parent',
        sessionMode: 'continuable',
      },
    }

    expect(sessionIdsForPage(state, 'one')).toEqual(['session-a'])
    expect(sessionIdsForPage(state, 'two')).toEqual(['child'])
    expect(sessionIdsForPage(state, 'empty')).toEqual([])
    expect(sessionIdsForPage(state, 'missing')).toEqual([])
  })

  it('uses DSH priority: pending interaction, then running, then unread completion', () => {
    const all = statuses([
      ['a', { pendingInteraction: { kind: 'approval' }, running: true, completionUnread: true }],
      ['b', { running: true, completionUnread: true }],
      ['c', { completionUnread: true }],
    ])
    expect(deriveWorkspaceSessionStatus(['a', 'b', 'c'], all)).toMatchObject({
      state: 'warning',
      count: 1,
    })
    expect(deriveWorkspaceSessionStatus(['b', 'c'], all)).toMatchObject({
      state: 'ongoing',
      count: 1,
    })
    expect(deriveWorkspaceSessionStatus(['c'], all)).toMatchObject({
      state: 'done',
      count: 1,
    })
    expect(deriveWorkspaceSessionStatus([], all)).toBeNull()
  })

  it('recognizes the three pending kinds exposed by DSH rows and ignores others', () => {
    for (const kind of ['approval', 'plan-review', 'question']) {
      expect(isVisiblePendingInteraction(kind)).toBe(true)
    }
    expect(isVisiblePendingInteraction('other')).toBe(false)
    expect(isVisiblePendingInteraction(undefined)).toBe(false)
    const hidden = statuses([
      ['a', { pendingInteraction: { kind: 'not-displayed' }, running: true }],
    ])
    expect(deriveWorkspaceSessionStatus(['a'], hidden)).toMatchObject({
      state: 'ongoing',
      count: 1,
    })
    const mixed = statuses([
      ['a', { pendingInteraction: { kind: 'question' } }],
      ['b', { pendingInteraction: { kind: 'plan-review' } }],
      ['c', { pendingInteraction: { kind: 'approval' } }],
    ])
    expect(deriveWorkspaceSessionStatus(['a', 'b', 'c'], mixed)).toMatchObject({
      state: 'warning',
      count: 3,
    })
  })

  it('shows a failed unread completion as error, including when successes also exist', () => {
    const failed = statuses([
      ['a', { completionUnread: true, completionFailed: true }],
    ])
    expect(deriveWorkspaceSessionStatus(['a'], failed)).toMatchObject({
      state: 'error',
      count: 1,
    })
    const mixed = statuses([
      ['a', { completionUnread: true, completionFailed: true }],
      ['b', { completionUnread: true }],
      ['c', { completionUnread: true, completionFailed: true }],
    ])
    expect(deriveWorkspaceSessionStatus(['a', 'b', 'c'], mixed)).toMatchObject({
      state: 'error',
      count: 2,
    })
    // A failure flag only matters while the completion is unread.
    expect(deriveWorkspaceSessionStatus(['a'], statuses([
      ['a', { completionUnread: false, completionFailed: true }],
    ]))).toBeNull()
  })

  it('includes running subagents using the same host-status/summary fallback as DSH', () => {
    const sessions = {
      byId: {
        parent: { running: false },
        child: { running: true },
        idle: { running: false },
      },
      projectionsBySession: {
        parent: {
          values: {
            subagentCatalog: [{ id: 'child' }, { id: 'idle' }],
          },
        },
      },
    }
    expect(deriveWorkspaceSessionStatus(['parent'], undefined, sessions)).toMatchObject({
      state: 'ongoing',
      count: 1,
    })
    const statusOverride = statuses([['child', { running: false }]])
    // The status table's established value wins over the catalog summary.
    expect(deriveWorkspaceSessionStatus(['parent'], statusOverride, sessions)).toBeNull()
    // Without a status-table value, the live child summary still counts.
    expect(deriveWorkspaceSessionStatus(['parent'], statuses([]), sessions)).toMatchObject({
      state: 'ongoing',
      count: 1,
    })
    expect(deriveWorkspaceSessionStatus(['parent'], undefined, {
      byId: { parent: { running: true } },
    })).toMatchObject({ state: 'ongoing', count: 1 })
  })
})
