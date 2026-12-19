function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment)
  } catch {
    return fragment
  }
}

export function normalizeHeadingText(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()
}

/** A tolerant GitHub/Obsidian-like heading slug; duplicate suffixes are applied by the renderer. */
export function slugifyHeading(text: string): string {
  const slug = normalizeHeadingText(text)
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || 'heading'
}

function plainHeadingText(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/[*_~`]+/g, '')
    .trim()
}

export function findHeadingOffset(source: string, fragment: string): number | null {
  const decoded = decodeFragment(fragment)
  const targetText = normalizeHeadingText(decoded)
  const targetSlug = normalizeHeadingText(decoded.replace(/^#/, ''))
  let offset = 0
  let inFence = false
  for (const rawLine of source.split('\n')) {
    const line = rawLine.replace(/\r$/, '')
    if (/^\s{0,3}(```|~~~)/.test(line)) {
      inFence = !inFence
      offset += rawLine.length + 1
      continue
    }
    if (!inFence) {
      const match = /^\s{0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/.exec(line)
      if (match) {
        const heading = match[1]
        if (
          normalizeHeadingText(heading) === targetText
          || normalizeHeadingText(plainHeadingText(heading)) === targetText
          || normalizeHeadingText(slugifyHeading(plainHeadingText(heading))) === targetSlug
        ) {
          return offset
        }
      }
    }
    offset += rawLine.length + 1
  }
  return null
}

export function findRenderedHeading(root: HTMLElement, fragment: string): HTMLElement | null {
  const decoded = decodeFragment(fragment).replace(/^#/, '')
  const targetText = normalizeHeadingText(decoded)
  const targetSlug = normalizeHeadingText(slugifyHeading(decoded))
  for (const heading of root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')) {
    const id = heading.id
    const text = normalizeHeadingText(heading.textContent ?? '')
    if (id === decoded || normalizeHeadingText(id) === targetSlug || text === targetText || normalizeHeadingText(slugifyHeading(text)) === targetSlug) {
      return heading
    }
  }
  return null
}
