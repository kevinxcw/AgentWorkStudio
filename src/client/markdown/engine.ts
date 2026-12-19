import MarkdownIt from 'markdown-it'
import { parentDirectory, resolveUserPath } from '../../shared/paths'

/**
 * One renderer is shared by reading mode and inactive live-preview blocks.
 * Raw HTML is deliberately disabled: local notes are untrusted input, not a
 * place to execute scripts or inject arbitrary DOM. Markdown-it's default URL
 * validator also rejects script-capable link/image protocols.
 */
const markdown = new MarkdownIt({
  html: false,
  linkify: false,
  breaks: false,
  typographer: false,
})

markdown.core.ruler.after('inline', 'aws-task-checkboxes', (state) => {
  const listItems: Array<{ seenInline: boolean }> = []
  for (const token of state.tokens) {
    if (token.type === 'list_item_open') {
      listItems.push({ seenInline: false })
      continue
    }
    if (token.type === 'list_item_close') {
      listItems.pop()
      continue
    }
    if (token.type !== 'inline' || listItems.length === 0) continue
    const item = listItems[listItems.length - 1]
    if (item.seenInline) continue
    item.seenInline = true
    const children = token.children
    const first = children?.[0]
    if (!children || !first || first.type !== 'text') continue
    const match = /^\[([ xX])\]\s+/.exec(first.content)
    if (!match) continue
    first.content = first.content.slice(match[0].length)
    const checkbox = new state.Token('aws_task_checkbox', 'input', 0)
    checkbox.meta = { checked: match[1].toLowerCase() === 'x' }
    children.unshift(checkbox)
  }
})

markdown.renderer.rules.aws_task_checkbox = (tokens, idx) => {
  const checked = Boolean(tokens[idx].meta?.checked)
  const label = checked ? '已完成' : '未完成'
  return `<input class="md-task-checkbox" type="checkbox" disabled aria-label="${label}"${
    checked ? ' checked' : ''
  }>`
}

const defaultImageRule = markdown.renderer.rules.image
markdown.renderer.rules.image = (tokens, idx, options, env, self) => {
  const token = tokens[idx]
  const src = token.attrGet('src') ?? ''
  const remote = /^(?:https?:\/\/|\/\/|data:image\/)/i.test(src)
  if (!remote) {
    // A browser cannot resolve a local Markdown-relative path. Leave a stable
    // marker for the hydrator; never leave an empty `src` that reloads the UI.
    token.attrs = token.attrs?.filter(([name]) => name !== 'src') ?? null
    token.attrSet('data-aws-local-image', src)
  }
  token.attrSet('class', 'md-image')
  token.attrSet('loading', 'lazy')
  token.attrSet('decoding', 'async')
  token.attrSet('referrerpolicy', 'no-referrer')
  return defaultImageRule
    ? defaultImageRule(tokens, idx, options, env, self)
    : self.renderToken(tokens, idx, options)
}

const defaultLinkOpenRule = markdown.renderer.rules.link_open
markdown.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const token = tokens[idx]
  token.attrSet('target', '_blank')
  token.attrSet('rel', 'noopener noreferrer')
  return defaultLinkOpenRule
    ? defaultLinkOpenRule(tokens, idx, options, env, self)
    : self.renderToken(tokens, idx, options)
}

export interface MarkdownBlock {
  /** Offset of the first character of the top-level Markdown block. */
  from: number
  /** Exclusive offset just after the block's last content line. */
  to: number
  /** Zero-based lines, used for active-line decoration and diagnostics. */
  startLine: number
  endLine: number
}

export function renderMarkdown(source: string): string {
  return markdown.render(source)
}

export function renderMarkdownInline(source: string): string {
  return markdown.renderInline(source)
}

/**
 * Top-level Markdown blocks with exact source offsets. Blank separator lines
 * stay editable instead of being swallowed by a block widget. Lists,
 * blockquotes, tables and fenced code each reveal as one structurally stable
 * block when the cursor enters them.
 */
export function markdownBlocks(source: string): MarkdownBlock[] {
  if (!source) return []
  const lines = source.split('\n')
  const lineStarts: number[] = [0]
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 10) lineStarts.push(i + 1)
  }
  const blocks: MarkdownBlock[] = []
  for (const token of markdown.parse(source, {})) {
    if (token.level !== 0 || token.nesting < 0 || !token.map) continue
    const startLine = token.map[0]
    let endLine = Math.min(token.map[1], lines.length)
    while (endLine > startLine + 1 && lines[endLine - 1]?.trim() === '') endLine--
    const from = lineStarts[startLine]
    const to = endLine < lineStarts.length ? lineStarts[endLine] : source.length
    if (from === undefined || to <= from) continue
    blocks.push({ from, to, startLine, endLine })
  }
  return blocks
}

export interface TextSelectionRange {
  from: number
  to: number
}

/**
 * Blocks containing any caret/selection range. A caret at an adjacent block
 * boundary belongs to the following block; a caret at the very end of the
 * document still belongs to the final block.
 */
export function activeMarkdownBlockIndexes(
  blocks: MarkdownBlock[],
  ranges: TextSelectionRange[],
  documentLength: number,
): Set<number> {
  const active = new Set<number>()
  blocks.forEach((block, index) => {
    const hit = ranges.some((range) => {
      if (range.from === range.to) {
        if (range.from < block.from) return false
        return range.from < block.to || (block.to === documentLength && range.from === block.to)
      }
      return range.from < block.to && range.to > block.from
    })
    if (hit) active.add(index)
  })
  return active
}

function decodedLocalHref(href: string): string | null {
  const input = href.trim()
  if (!input || input.startsWith('#') || input.startsWith('//')) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(input)) return null
  const cut = input.search(/[?#]/)
  const raw = cut >= 0 ? input.slice(0, cut) : input
  if (!raw) return null
  try {
    const decoded = decodeURIComponent(raw)
    return decoded.includes('\0') ? null : decoded
  } catch {
    return null
  }
}

/** Resolve a relative, absolute, or `~`-prefixed Markdown asset/link path. */
export function resolveLocalMarkdownPath(
  href: string,
  documentPath: string,
  home: string,
): string | null {
  const decoded = decodedLocalHref(href)
  if (!decoded) return null
  return resolveUserPath(decoded, home, parentDirectory(documentPath))
}

export type MarkdownLinkTarget =
  | { kind: 'external'; href: string }
  | { kind: 'local'; path: string }

export function resolveMarkdownLink(
  href: string,
  documentPath: string,
  home: string,
): MarkdownLinkTarget | null {
  const input = href.trim()
  if (!input || input.startsWith('#')) return null
  if (/^(?:https?:\/\/|mailto:)/i.test(input) || input.startsWith('//')) {
    return { kind: 'external', href: input }
  }
  const path = resolveLocalMarkdownPath(input, documentPath, home)
  return path ? { kind: 'local', path } : null
}
