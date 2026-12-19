import { workbenchApi } from '../api'
import { wikiCandidatePaths, wikiSearchNames, type WikiLink } from './wiki'

export interface ResolvedWikiLink {
  path: string
  kind: 'file' | 'directory'
  fragment?: string
}

/**
 * Resolve relative to the source note first, then the workspace root, and
 * finally by bounded basename search for Obsidian's shortest-path links.
 */
export async function resolveWikiLink(
  link: WikiLink,
  sourceDocument: string,
  home: string,
  workspaceRoot: string,
): Promise<ResolvedWikiLink> {
  if (!link.targetPath) {
    return {
      path: sourceDocument,
      kind: 'file',
      ...(link.fragment ? { fragment: link.fragment } : {}),
    }
  }
  const candidates = wikiCandidatePaths(link.targetPath, sourceDocument, home, workspaceRoot)
  for (const candidate of candidates) {
    try {
      const info = await workbenchApi.statPath(candidate)
      return {
        path: info.path,
        kind: info.kind,
        ...(link.fragment ? { fragment: link.fragment } : {}),
      }
    } catch {
      // Try the next candidate.
    }
  }
  if (workspaceRoot) {
    for (const name of wikiSearchNames(link.targetPath)) {
      try {
        const found = await workbenchApi.findWikiFile(workspaceRoot, name)
        if (found.path) {
          return {
            path: found.path,
            kind: 'file',
            ...(link.fragment ? { fragment: link.fragment } : {}),
          }
        }
      } catch {
        // Search is best-effort; continue with remaining names.
      }
    }
  }
  throw new Error(`找不到双链目标：${link.targetPath}`)
}
