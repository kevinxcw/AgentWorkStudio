import { useEffect, useRef, useState } from 'react'

/**
 * Tracks workspaces that have stayed off the visible workbench canvas longer
 * than the idle threshold. Only the active workspace is exempt; leaving the
 * panel entirely unmounts it through React and parks state in the runtimes.
 * Timers are derived from wall-clock timestamps so unrelated state changes do
 * not keep resetting or prematurely expiring the deadline.
 */
export function useDormantPageIds(
  pageIds: readonly string[],
  activePageId: string,
  idleSeconds: number,
): ReadonlySet<string> {
  const [dormant, setDormant] = useState<ReadonlySet<string>>(() => new Set<string>())
  const inactiveSinceRef = useRef(new Map<string, number>())
  const pageIdsKey = pageIds.join('\u0000')

  useEffect(() => {
    const now = Date.now()
    const ids = new Set(pageIds)
    const inactiveSince = inactiveSinceRef.current
    for (const pageId of [...inactiveSince.keys()]) {
      if (!ids.has(pageId) || pageId === activePageId) inactiveSince.delete(pageId)
    }
    if (idleSeconds <= 0) {
      inactiveSince.clear()
      setDormant((previous) => (previous.size === 0 ? previous : new Set<string>()))
      return
    }
    for (const pageId of pageIds) {
      if (pageId === activePageId) continue
      if (!inactiveSince.has(pageId)) inactiveSince.set(pageId, now)
    }
    // Waking must be synchronous with the tab click, not one timer tick later.
    setDormant((previous) => {
      if (!previous.has(activePageId)) return previous
      const next = new Set(previous)
      next.delete(activePageId)
      return next
    })

    const idleMs = idleSeconds * 1000
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = (): void => {
      const current = Date.now()
      const next = new Set<string>()
      let earliest = Number.POSITIVE_INFINITY
      for (const pageId of pageIds) {
        if (pageId === activePageId) continue
        const since = inactiveSince.get(pageId) ?? current
        if (!inactiveSince.has(pageId)) inactiveSince.set(pageId, since)
        const remaining = idleMs - (current - since)
        if (remaining <= 0) next.add(pageId)
        else earliest = Math.min(earliest, remaining)
      }
      setDormant((previous) => {
        if (previous.size === next.size && [...previous].every((id) => next.has(id))) return previous
        return next
      })
      if (Number.isFinite(earliest)) {
        timer = setTimeout(tick, Math.max(10, Math.min(earliest + 5, 2_147_000_000)))
      }
    }
    tick()
    return () => {
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [pageIdsKey, activePageId, idleSeconds])

  return dormant
}
