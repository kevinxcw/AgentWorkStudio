import { describe, expect, it } from 'vitest'
import {
  buildProjectDirectoryChoices,
  selectedProjectDirectoryChoice,
  selectedProjectDirectoryPath,
  type ProjectDirectoryChoice,
} from '../src/client/ui/state/projectDirectoryChoices'
import type { PickerWorkspaceSnapshot } from '../src/client/ui/state/sessionChoices'

describe('new-window sidebar project directory choices', () => {
  it('lists every valid sidebar Workspace in sidebar order, even without Sessions', () => {
    const snapshot: PickerWorkspaceSnapshot = {
      items: [
        {
          workspaceId: 'research',
          title: ' 调研项目 ',
          path: '/Users/x/Projects/research/',
          sessionIds: [],
        },
        {
          workspaceId: 'unnamed',
          title: '   ',
          path: '/Users/x/Projects/alpha',
          sessionIds: [],
        },
        {
          workspaceId: 'nested',
          path: '/mnt/data/../shared',
        },
        {
          workspaceId: 'root',
          title: '',
          path: '/',
        },
        {
          workspaceId: 'research',
          title: 'Duplicate id',
          path: '/Users/x/Projects/ignored',
        },
        {
          workspaceId: 'same-directory',
          title: 'Duplicate directory',
          path: '/Users/x/Projects/research',
        },
        {
          workspaceId: 'same-directory-second',
          title: 'Another project in the same folder',
          path: '/Users/x/Projects/research/',
        },
      ],
    }
    expect(buildProjectDirectoryChoices(snapshot)).toEqual([
      {
        workspaceId: 'research',
        title: '调研项目',
        path: '/Users/x/Projects/research',
      },
      {
        workspaceId: 'unnamed',
        title: 'alpha',
        path: '/Users/x/Projects/alpha',
      },
      {
        workspaceId: 'nested',
        title: 'shared',
        path: '/mnt/shared',
      },
      {
        workspaceId: 'root',
        title: '未命名工作区',
        path: '/',
      },
      {
        workspaceId: 'same-directory',
        title: 'Duplicate directory',
        path: '/Users/x/Projects/research',
      },
      {
        workspaceId: 'same-directory-second',
        title: 'Another project in the same folder',
        path: '/Users/x/Projects/research',
      },
    ])
  })

  it('ignores unavailable or malformed entries and tolerates a missing snapshot', () => {
    expect(buildProjectDirectoryChoices(undefined)).toEqual([])
    expect(buildProjectDirectoryChoices({})).toEqual([])
    expect(buildProjectDirectoryChoices({ items: [] })).toEqual([])
    const malformed = {
      items: [
        null,
        { workspaceId: '', path: '/missing-id' },
        { title: 'Missing id', path: '/missing-id' },
        { workspaceId: 'empty', path: '' },
        { workspaceId: 'relative', path: 'Projects/not-absolute' },
        { workspaceId: 'tildify', path: '~/Projects/not-expanded-by-dsh' },
        { workspaceId: 'numeric', path: 42 },
        { workspaceId: 'missing-path', title: 'No path' },
        { workspaceId: 'valid', path: '/work/valid' },
      ],
    } as unknown as PickerWorkspaceSnapshot
    expect(buildProjectDirectoryChoices(malformed)).toEqual([
      { workspaceId: 'valid', title: 'valid', path: '/work/valid' },
    ])
  })

  it('derives the highlight from the current field value rather than storing a choice', () => {
    const choices: ProjectDirectoryChoice[] = [
      { workspaceId: 'research', title: '调研', path: '/Users/x/Projects/research' },
      { workspaceId: 'alpha', title: 'alpha', path: '/Users/x/Projects/alpha' },
    ]
    const home = '/Users/x'
    const base = '/Users/x/Projects'
    const selected = (input: string) =>
      selectedProjectDirectoryPath(choices, input, home, base)

    expect(selected('/Users/x/Projects/research')).toBe('/Users/x/Projects/research')
    expect(selected('/Users/x/Projects/research/')).toBe('/Users/x/Projects/research')
    expect(selected('~/Projects/research')).toBe('/Users/x/Projects/research')
    expect(selected('research')).toBe('/Users/x/Projects/research')
    expect(selected('./alpha/')).toBe('/Users/x/Projects/alpha')

    // Paths outside the sidebar remain valid input but have no selected row.
    expect(selected('/Users/x/Projects/other')).toBeUndefined()
    expect(selected('/Users/x/Projects/research-notes')).toBeUndefined()
    expect(selected('')).toBeUndefined()
    expect(selected('   ')).toBeUndefined()
    expect(selected('~')).toBeUndefined()
  })

  it('keeps the chosen Workspace id when several projects share one directory', () => {
    const choices: ProjectDirectoryChoice[] = [
      { workspaceId: 'first', title: 'First', path: '/Users/x/Projects/shared' },
      { workspaceId: 'second', title: 'Second', path: '/Users/x/Projects/shared' },
    ]
    const pick = (input: string, preferredWorkspaceId?: string) =>
      selectedProjectDirectoryChoice(
        choices,
        input,
        '/Users/x',
        '/Users/x/Projects',
        preferredWorkspaceId,
      )

    expect(pick('/Users/x/Projects/shared/')?.workspaceId).toBe('first')
    expect(pick('/Users/x/Projects/shared', 'second')?.workspaceId).toBe('second')
    // Editing the directory after selecting a row must not retain an unrelated id.
    expect(pick('/Users/x/Projects/elsewhere', 'second')).toBeUndefined()
    expect(pick('/Users/x/Projects/shared', 'missing')?.workspaceId).toBe('first')
    // The path-only compatibility helper still resolves the same display value.
    expect(selectedProjectDirectoryPath(
      choices,
      '/Users/x/Projects/shared',
      '/Users/x',
      '/Users/x/Projects',
      'second',
    )).toBe('/Users/x/Projects/shared')
  })
})
