/**
 * Pure projection of DSH's sidebar Workspaces into directory choices for a
 * new Session. DSH owns project creation, naming and ordering. Every existing
 * Workspace with a usable absolute directory is selectable, even when it has
 * no visible Sessions; the dialog never persists a second project list.
 */

import { normalizeAbsolutePath, resolveUserPath } from '../../../shared/paths'
import {
  workspaceChoiceTitle,
  type PickerWorkspaceSnapshot,
} from './sessionChoices'

export interface ProjectDirectoryChoice {
  workspaceId: string
  title: string
  /** Normalized absolute directory written to the existing working-directory field. */
  path: string
}

export function buildProjectDirectoryChoices(
  snapshot: PickerWorkspaceSnapshot | undefined,
): ProjectDirectoryChoice[] {
  const workspaces = Array.isArray(snapshot?.items) ? snapshot.items : []
  const seenIds = new Set<string>()
  const seenPaths = new Set<string>()
  const choices: ProjectDirectoryChoice[] = []
  for (const workspace of workspaces) {
    if (!workspace || typeof workspace.workspaceId !== 'string' || !workspace.workspaceId) continue
    if (seenIds.has(workspace.workspaceId)) continue
    if (typeof workspace.path !== 'string' || !workspace.path.startsWith('/')) continue
    const path = normalizeAbsolutePath(workspace.path)
    if (seenPaths.has(path)) continue
    seenIds.add(workspace.workspaceId)
    seenPaths.add(path)
    choices.push({
      workspaceId: workspace.workspaceId,
      title: workspaceChoiceTitle(workspace),
      path,
    })
  }
  return choices
}

/**
 * Match the current working-directory input against the sidebar choices.
 * The field accepts absolute, `~/...` and relative paths, so selection is
 * derived from the same resolution used on submit rather than stored
 * separately. Editing or picking any other directory clears the highlight.
 */
export function selectedProjectDirectoryPath(
  choices: readonly ProjectDirectoryChoice[],
  input: string,
  home: string,
  base: string,
): string | undefined {
  const resolved = resolveUserPath(input, home, base)
  if (!resolved) return undefined
  return choices.find((choice) => choice.path === resolved)?.path
}
