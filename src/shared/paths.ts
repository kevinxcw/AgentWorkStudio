/**
 * Small POSIX path helpers shared by the browser and Host. The workbench runs
 * on the local macOS desktop today, so persisted paths use absolute POSIX
 * paths with `/` separators. These helpers deliberately do not touch the
 * filesystem; the Host still checks the real path before reading or writing.
 */

export function normalizeAbsolutePath(value: string): string {
  const absolute = value.startsWith('/')
  const parts: string[] = []
  for (const part of value.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') parts.pop()
      else if (!absolute) parts.push('..')
      continue
    }
    parts.push(part)
  }
  if (absolute) return parts.length > 0 ? `/${parts.join('/')}` : '/'
  return parts.length > 0 ? parts.join('/') : '.'
}

/** Expand `~` and normalize an absolute path. Returns null when it is not absolute. */
export function expandHomePath(value: string, home: string): string | null {
  const input = value.trim()
  if (!input) return null
  if (input === '~') return normalizeAbsolutePath(home)
  if (input.startsWith('~/')) return normalizeAbsolutePath(`${home}/${input.slice(2)}`)
  if (input.startsWith('/')) return normalizeAbsolutePath(input)
  return null
}

/**
 * Resolve a user-entered directory/file path. Absolute paths and `~/...` are
 * accepted; relative input is resolved against `base`, when supplied.
 */
export function resolveUserPath(value: string, home: string, base?: string): string | null {
  const expanded = expandHomePath(value, home)
  if (expanded) return expanded
  const input = value.trim()
  if (!input || !base || !base.startsWith('/')) return null
  return normalizeAbsolutePath(`${base}/${input}`)
}

export function parentDirectory(path: string): string {
  const normalized = normalizeAbsolutePath(path)
  if (normalized === '/') return '/'
  const slash = normalized.lastIndexOf('/')
  return slash <= 0 ? '/' : normalized.slice(0, slash)
}

export function joinAbsolutePath(base: string, relative: string): string {
  return normalizeAbsolutePath(`${base}/${relative}`)
}

/** Resolve a pre-schema-4 relative workbench path against the old global root. */
export function resolveLegacyWorkbenchPath(value: string, oldRoot: string): string {
  return expandHomePath(value, oldRoot) ?? (value.startsWith('/')
    ? normalizeAbsolutePath(value)
    : joinAbsolutePath(oldRoot, value))
}

export function formatHomePath(path: string, home: string, maxLength = 54): string {
  const normalizedPath = normalizeAbsolutePath(path)
  const normalizedHome = normalizeAbsolutePath(home)
  let display = normalizedPath
  if (normalizedPath === normalizedHome) display = '~'
  else if (normalizedHome !== '/' && normalizedPath.startsWith(`${normalizedHome}/`)) {
    display = `~${normalizedPath.slice(normalizedHome.length)}`
  }
  if (display.length <= maxLength) return display
  const keepEnd = Math.max(12, Math.floor(maxLength * 0.62))
  const keepStart = Math.max(8, maxLength - keepEnd - 1)
  return `${display.slice(0, keepStart)}…${display.slice(-keepEnd)}`
}

