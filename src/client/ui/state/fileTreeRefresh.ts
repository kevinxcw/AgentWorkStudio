/**
 * Renderer-side signal after a file-tree mutation. Directory listings are
 * derived data cached per pane, so every Files window refreshes after another
 * window creates, renames, moves, copies or deletes something.
 */
const listeners = new Set<() => void>()

export function requestFileTreeRefresh(): void {
  for (const listener of [...listeners]) listener()
}

export function subscribeFileTreeRefresh(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
