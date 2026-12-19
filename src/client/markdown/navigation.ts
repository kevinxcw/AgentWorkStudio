export interface HeadingReveal {
  path: string
  fragment: string
  nonce: number
}

const EVENT_NAME = 'aws:reveal-heading'
let pending: { path: string; fragment: string; expires: number } | null = null
let nonce = 0

export function requestHeadingReveal(path: string, fragment: string): void {
  if (!path || !fragment) return
  const detail: HeadingReveal = { path, fragment, nonce: ++nonce }
  pending = { path, fragment, expires: Date.now() + 4000 }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<HeadingReveal>(EVENT_NAME, { detail }))
  }
}

export function consumePendingHeadingReveal(path: string): string | null {
  if (!pending || pending.path !== path || Date.now() > pending.expires) return null
  const fragment = pending.fragment
  pending = null
  return fragment
}

export function clearPendingHeadingReveals(): void {
  pending = null
}

export function subscribeHeadingReveal(handler: (reveal: HeadingReveal) => void): () => void {
  if (typeof window === 'undefined') return () => undefined
  const listener = (event: Event) => {
    const custom = event as CustomEvent<HeadingReveal>
    if (custom.detail?.path && custom.detail.fragment) handler(custom.detail)
  }
  window.addEventListener(EVENT_NAME, listener)
  return () => window.removeEventListener(EVENT_NAME, listener)
}
