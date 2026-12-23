/**
 * In-memory file-tree clipboard. It is intentionally not persisted: a cut or
 * copy is a live intent for this workbench session, like VS Code Explorer's
 * clipboard, and should not resurrect a stale path after a restart.
 */
export interface FileTreeClipboard {
  mode: 'copy' | 'cut'
  paths: string[]
}

let current: FileTreeClipboard | null = null
const listeners = new Set<() => void>()

export function getFileTreeClipboard(): FileTreeClipboard | null {
  return current
}

export function subscribeFileTreeClipboard(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setFileTreeClipboard(mode: 'copy' | 'cut', paths: string[]): void {
  if (paths.length === 0) return
  current = { mode, paths: [...paths] }
  for (const listener of [...listeners]) listener()
}

export function clearFileTreeClipboard(): void {
  if (current === null) return
  current = null
  for (const listener of [...listeners]) listener()
}

/** Keep a copied/cut intent attached when its entry (or ancestor) is renamed or moved. */
export function remapFileTreeClipboard(from: string, to: string): void {
  const clip = current
  if (!clip || from === to) return
  let changed = false
  const paths = clip.paths.map((path) => {
    if (path === from) {
      changed = true
      return to
    }
    if (from !== '/' && path.startsWith(`${from}/`)) {
      changed = true
      return `${to}${path.slice(from.length)}`
    }
    return path
  })
  if (!changed) return
  current = { ...clip, paths }
  for (const listener of [...listeners]) listener()
}

/** A successful move no longer has anything to cut at the old paths. */
export function consumeCutClipboard(): void {
  if (current?.mode === 'cut') clearFileTreeClipboard()
}
