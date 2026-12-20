/** Shared contracts for the workbench's own browser history and password vault. */

export interface BrowserHistoryEntry {
  id: string
  url: string
  title: string
  visitedAt: number
}

/** Password managers list this metadata; secrets never appear in this shape. */
export interface BrowserCredentialSummary {
  id: string
  origin: string
  username: string
  updatedAt: number
}

/** Returned only by an explicit per-record reveal request. */
export interface BrowserCredentialSecret extends BrowserCredentialSummary {
  password: string
}

/**
 * Credentials are scoped to an exact origin. HTTPS is the normal case;
 * loopback HTTP is included because Chromium treats localhost as a secure
 * context and it lets local development sites be used without widening
 * ordinary HTTP sites.
 */
export function browserCredentialOrigin(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.username !== '' || parsed.password !== '') return null
  if (parsed.protocol === 'https:') return parsed.origin
  if (
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]' ||
      parsed.hostname === '::1')
  ) {
    return parsed.origin
  }
  return null
}
