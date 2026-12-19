import MarkdownIt from 'markdown-it'
import { parentDirectory, resolveUserPath } from '../../shared/paths'
import { escapeHtml, renderMath } from './math'
import { slugifyHeading } from './headings'
import { parseWikiLink, wikiDisplayText, type WikiLink } from './wiki'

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

function mathMarkup(tex: string, display: boolean): string {
  const result = renderMath(tex.trim(), display)
  if (result.error) {
    const delimiters = display ? '$$' : '$'
    return `<span class="md-math-error" role="math" title="${escapeHtml(result.error)}">${
      escapeHtml(`${delimiters}${tex}${delimiters}`)
    }</span>`
  }
  return `<span class="md-math ${display ? 'md-math-display' : 'md-math-inline'}" role="math">${result.html}</span>`
}

function mathBlockRule(
  state: {
    src: string
    bMarks: number[]
    tShift: number[]
    eMarks: number[]
    sCount: number[]
    blkIndent: number
    line: number
    push: (type: string, tag: string, nesting: number) => {
      block: boolean
      content: string
      markup: string
      map: [number, number]
    }
  },
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false
  const opening = state.bMarks[startLine] + state.tShift[startLine]
  if (!state.src.startsWith('$$', opening)) return false
  const contentStart = opening + 2
  let line = startLine
  let lineStart = contentStart
  let lineEnd = state.eMarks[startLine]
  let closeLine = -1
  let contentEnd = -1
  while (line < endLine) {
    const haystack = state.src.slice(lineStart, lineEnd)
    let index = -1
    for (let searchFrom = 0; searchFrom < haystack.length;) {
      const candidate = haystack.indexOf('$$', searchFrom)
      if (candidate < 0) break
      const absolute = lineStart + candidate
      let slashes = 0
      for (let cursor = absolute - 1; cursor >= lineStart && state.src[cursor] === '\\'; cursor--) {
        slashes++
      }
      if (slashes % 2 === 0) {
        index = candidate
        break
      }
      searchFrom = candidate + 2
    }
    if (index >= 0) {
      const absolute = lineStart + index
      if (state.src.slice(absolute + 2, lineEnd).trim() !== '') return false
      closeLine = line
      contentEnd = absolute
      break
    }
    line++
    if (line < endLine) {
      lineStart = state.bMarks[line] + state.tShift[line]
      lineEnd = state.eMarks[line]
    }
  }
  if (closeLine < 0 || contentEnd <= contentStart) return false
  if (silent) return true
  const content = state.src.slice(contentStart, contentEnd).trim()
  if (!content) return false
  const token = state.push('math_block', 'math', 0)
  token.block = true
  token.content = content
  token.markup = '$$'
  token.map = [startLine, closeLine + 1]
  state.line = closeLine + 1
  return true
}

function mathInlineRule(
  state: {
    src: string
    pos: number
    posMax: number
    push: (type: string, tag: string, nesting: number) => {
      content: string
      markup: string
      meta: { display: boolean; source: string }
    }
  },
  silent: boolean,
): boolean {
  const start = state.pos
  if (state.src[start] !== '$') return false
  const display = state.src[start + 1] === '$'
  const delimiter = display ? '$$' : '$'
  if (!display) {
    if (start + 1 >= state.posMax || /\s/.test(state.src[start + 1])) return false
  }
  let cursor = start + delimiter.length
  while (cursor < state.posMax) {
    const character = state.src[cursor]
    if (character === '\\') {
      cursor += 2
      continue
    }
    if (!display && character === '\n') return false
    if (state.src.startsWith(delimiter, cursor)) {
      if (!display && (cursor === start + 1 || /\s/.test(state.src[cursor - 1]))) {
        cursor += 1
        continue
      }
      const source = state.src.slice(start, cursor + delimiter.length)
      const content = state.src.slice(start + delimiter.length, cursor)
      if (!content.trim()) {
        cursor += delimiter.length
        continue
      }
      if (!silent) {
        const token = state.push(display ? 'math_inline_display' : 'math_inline', 'math', 0)
        token.content = content
        token.markup = delimiter
        token.meta = { display, source }
      }
      state.pos = cursor + delimiter.length
      return true
    }
    cursor++
  }
  return false
}

function applyMathPlugin(instance: MarkdownIt): void {
  instance.block.ruler.before('fence', 'aws_math_block', mathBlockRule as never)
  instance.inline.ruler.after('backticks', 'aws_math_inline', mathInlineRule as never)
  instance.renderer.rules.math_block = (tokens, index) => {
    const token = tokens[index]
    return `<div class="md-math-block">${mathMarkup(token.content, true)}</div>\n`
  }
  instance.renderer.rules.math_inline = (tokens, index) =>
    mathMarkup(tokens[index].content, false)
  instance.renderer.rules.math_inline_display = (tokens, index) =>
    `<span class="md-math-inline-display">${mathMarkup(tokens[index].content, true)}</span>`
}

applyMathPlugin(markdown)

/** Standalone wikilink/embed markup shared by Markdown rendering and Live Preview widgets. */
export function wikiLinkMarkup(link: WikiLink): string {
  const raw = escapeHtml(encodeURIComponent(link.raw))
  if (link.embed) {
    return `<span class="md-wiki-embed" data-aws-wiki-embed="${raw}" data-wiki-embed="true" data-testid="markdown-wiki-embed"></span>`
  }
  return `<a href="#" class="md-wikilink" data-wikilink="${raw}" data-wiki-embed="false" data-testid="markdown-wikilink">${escapeHtml(wikiDisplayText(link))}</a>`
}

function wikiInlineRule(
  state: {
    src: string
    pos: number
    posMax: number
    push: (type: string, tag: string, nesting: number) => {
      meta: { link: WikiLink }
      content: string
    }
  },
  silent: boolean,
): boolean {
  const start = state.pos
  const embed = state.src.startsWith('![[', start)
  if (!embed && !state.src.startsWith('[[', start)) return false
  const innerStart = start + (embed ? 3 : 2)
  let close = innerStart
  while (close < state.posMax) {
    const character = state.src[close]
    if (character === '\n' || character === '\r' || character === '[') return false
    if (character === ']' && state.src[close + 1] === ']') break
    close++
  }
  if (close + 1 >= state.posMax || state.src[close] !== ']' || state.src[close + 1] !== ']') return false
  const link = parseWikiLink(state.src.slice(innerStart, close), embed)
  if (!link) return false
  if (!silent) {
    const token = state.push('aws_wikilink', 'wiki', 0)
    token.meta = { link }
    token.content = link.raw
  }
  state.pos = close + 2
  return true
}

markdown.inline.ruler.after('backticks', 'aws_wikilink', wikiInlineRule as never)
markdown.renderer.rules.aws_wikilink = (tokens, index) =>
  wikiLinkMarkup(tokens[index].meta.link as WikiLink)

// Deterministic heading anchors support file.md#标题 and [[Note#标题]].
markdown.core.ruler.after('inline', 'aws_heading_ids', (state) => {
  const counts = new Map<string, number>()
  for (let index = 0; index < state.tokens.length; index++) {
    const token = state.tokens[index]
    if (token.type !== 'heading_open') continue
    const inline = state.tokens[index + 1]
    const text = (inline?.children ?? [])
      .filter((child) => child.type === 'text' || child.type === 'code_inline' || child.type === 'aws_wikilink')
      .map((child) => child.type === 'aws_wikilink'
        ? wikiDisplayText(child.meta.link as WikiLink)
        : child.content)
      .join('')
      || inline?.content
      || ''
    const base = slugifyHeading(text)
    const count = counts.get(base) ?? 0
    counts.set(base, count + 1)
    token.attrSet('id', count === 0 ? base : `${base}-${count + 1}`)
  }
})

const defaultFenceRule = markdown.renderer.rules.fence
markdown.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const token = tokens[idx]
  const info = token.info.trim().split(/\s+/)[0]?.toLowerCase()
  if (info === 'mermaid') {
    const source = token.content
    return `<div class="md-mermaid-block" data-aws-mermaid="${escapeHtml(encodeURIComponent(source))}" data-testid="markdown-mermaid"><span class="md-mermaid-pending">正在渲染 Mermaid 图表…</span><pre class="md-mermaid-source">${escapeHtml(source)}</pre></div>\n`
  }
  return defaultFenceRule
    ? defaultFenceRule(tokens, idx, options, env, self)
    : self.renderToken(tokens, idx, options)
}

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

function decodedLocalHref(href: string): { path: string; fragment?: string } | null {
  const input = href.trim()
  if (!input || input.startsWith('//')) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(input)) return null
  const hash = input.indexOf('#')
  const beforeHash = hash >= 0 ? input.slice(0, hash) : input
  const query = beforeHash.indexOf('?')
  const raw = query >= 0 ? beforeHash.slice(0, query) : beforeHash
  if (!raw) return null
  try {
    const decoded = decodeURIComponent(raw)
    if (decoded.includes('\0')) return null
    let fragment: string | undefined
    if (hash >= 0) {
      try {
        fragment = decodeURIComponent(input.slice(hash + 1))
      } catch {
        fragment = input.slice(hash + 1)
      }
      if (!fragment) fragment = undefined
    }
    return { path: decoded, ...(fragment ? { fragment } : {}) }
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
  return resolveUserPath(decoded.path, home, parentDirectory(documentPath))
}

export type MarkdownLinkTarget =
  | { kind: 'external'; href: string }
  | { kind: 'anchor'; fragment: string }
  | { kind: 'local'; path: string; fragment?: string }

export function resolveMarkdownLink(
  href: string,
  documentPath: string,
  home: string,
): MarkdownLinkTarget | null {
  const input = href.trim()
  if (!input) return null
  if (/^(?:https?:\/\/|mailto:)/i.test(input) || input.startsWith('//')) {
    return { kind: 'external', href: input }
  }
  if (input.startsWith('#')) {
    let fragment = input.slice(1)
    try {
      fragment = decodeURIComponent(fragment)
    } catch {
      // Keep the raw fragment when it is not valid percent encoding.
    }
    return fragment ? { kind: 'anchor', fragment } : null
  }
  const decoded = decodedLocalHref(input)
  const path = decoded
    ? resolveUserPath(decoded.path, home, parentDirectory(documentPath))
    : null
  return path
    ? { kind: 'local', path, ...(decoded?.fragment ? { fragment: decoded.fragment } : {}) }
    : null
}
