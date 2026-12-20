/**
 * Transient refresh signal for HTML preview windows. Saving or selecting the
 * preview again asks every mounted window for that file to re-read disk.
 */
const listeners = new Map<string, Set<() => void>>()

export function requestHtmlPreviewRefresh(path: string): void {
  const current = listeners.get(path)
  if (!current) return
  for (const listener of [...current]) listener()
}

export function subscribeHtmlPreviewRefresh(path: string, listener: () => void): () => void {
  let current = listeners.get(path)
  if (!current) {
    current = new Set()
    listeners.set(path, current)
  }
  current.add(listener)
  return () => {
    const active = listeners.get(path)
    if (!active) return
    active.delete(listener)
    if (active.size === 0) listeners.delete(path)
  }
}
