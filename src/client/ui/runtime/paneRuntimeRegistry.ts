/**
 * In-memory lifecycle for parked window runtimes. Hibernating a pane keeps
 * its editable history / terminal buffer alive; actually closing the pane or
 * disposing the plugin removes those references.
 */

const cleanups = new Map<string, Set<() => void>>()

export function registerPaneRuntimeCleanup(paneId: string, cleanup: () => void): () => void {
  let entries = cleanups.get(paneId)
  if (!entries) {
    entries = new Set()
    cleanups.set(paneId, entries)
  }
  entries.add(cleanup)
  return () => {
    const current = cleanups.get(paneId)
    if (!current) return
    current.delete(cleanup)
    if (current.size === 0) cleanups.delete(paneId)
  }
}

export function disposePaneRuntimes(paneId: string): void {
  const entries = cleanups.get(paneId)
  if (!entries) return
  cleanups.delete(paneId)
  for (const cleanup of [...entries]) {
    try {
      cleanup()
    } catch {
      // A parked renderer must never block closing a window.
    }
  }
}

export function retainPaneRuntimes(livePaneIds: ReadonlySet<string>): void {
  for (const paneId of [...cleanups.keys()]) {
    if (!livePaneIds.has(paneId)) disposePaneRuntimes(paneId)
  }
}

export function disposeAllPaneRuntimes(): void {
  for (const paneId of [...cleanups.keys()]) disposePaneRuntimes(paneId)
}
