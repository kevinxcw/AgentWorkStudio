import {
  Prec,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Range,
  type StateEffectType,
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  showTooltip,
  type DecorationSet,
  type Tooltip,
  type TooltipView,
  type ViewUpdate,
} from '@codemirror/view'
import { markdownLanguage } from '@codemirror/lang-markdown'
import type { SyntaxNode } from '@lezer/common'
import {
  resolveMarkdownLink,
  renderMarkdown,
  renderMarkdownInline,
  wikiLinkMarkup,
} from '../../markdown/engine'
import { activeMathRange, findMathRanges, type MathRange, type TextRange } from '../../markdown/mathRanges'
import { renderMath } from '../../markdown/math'
import { hydrateMarkdownDom } from '../../markdown/assets'
import { findWikiRanges, type WikiLink } from '../../markdown/wiki'
import { resolveWikiLink } from '../../markdown/wikiResolver'

interface LivePreviewOptions {
  documentPath: string
  home: string
  workspaceRoot?: string
  onOpenPath?: (path: string, fragment?: string) => void
  onOpenFragment?: (fragment: string) => void
  onLinkError?: (message: string) => void
}

interface ActiveMath {
  tex: string
  display: boolean
  from: number
  to: number
}

interface MarkdownTreeAnalysis {
  tree: ReturnType<typeof markdownLanguage.parser.parse>
  mathRanges: MathRange[]
}

interface LivePreviewState {
  analysis: MarkdownTreeAnalysis
  activeMath?: ActiveMath
  /** Display math ranges whose source lines are currently revealed. */
  activeDisplayMath: TextRange[]
  decorations: DecorationSet
  inactiveBlocks: TextRange[]
}

type CleanupElement = HTMLElement & { __awsCleanup?: () => void }

function cleanupWidget(dom: HTMLElement): void {
  ;(dom as CleanupElement).__awsCleanup?.()
}

function widgetClickToSource(
  view: EditorView,
  root: HTMLElement,
  anchor?: number,
  beforeClick?: () => void,
): void {
  root.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return
    beforeClick?.()
    const target = anchor ?? view.posAtDOM(root)
    event.preventDefault()
    view.dispatch({ selection: { anchor: target }, scrollIntoView: true })
    view.focus()
  })
}

class MathWidget extends WidgetType {
  constructor(
    readonly tex: string,
    readonly display: boolean,
    readonly mathHtml: string,
    readonly editPos: number,
  ) {
    super()
  }

  eq(other: MathWidget): boolean {
    return this.tex === other.tex && this.display === other.display && this.editPos === other.editPos
  }

  toDOM(view: EditorView): HTMLElement {
    const root = document.createElement(this.display ? 'span' : 'span')
    root.className = `md-math ${this.display ? 'md-math-inline-display' : 'md-math-inline'} cm-md-math-widget`
    root.dataset.testid = 'markdown-live-math'
    root.dataset.mathDisplay = this.display ? 'true' : 'false'
    root.innerHTML = this.mathHtml
    widgetClickToSource(view, root, this.editPos)
    return root
  }

  ignoreEvent(): boolean {
    return true
  }
}

class MathBlockWidget extends WidgetType {
  constructor(
    readonly tex: string,
    readonly mathHtml: string,
    readonly editPos: number,
  ) {
    super()
  }

  eq(other: MathBlockWidget): boolean {
    return this.tex === other.tex && this.editPos === other.editPos
  }

  toDOM(view: EditorView): HTMLElement {
    const root = document.createElement('div')
    root.className = 'md-body md-live-block md-math-block-widget'
    root.dataset.testid = 'markdown-live-math-block'
    root.dataset.mathTex = this.tex
    root.innerHTML = `<div class="md-math-block">${this.mathHtml}</div>`
    widgetClickToSource(view, root, this.editPos, () => {
      rememberRenderedMathHeight(view, this.tex, root.getBoundingClientRect().height)
    })
    // Measure after layout so leaving and re-entering this formula can keep
    // the exact same block footprint. A click also measures synchronously
    // above, which covers the very first interaction before this rAF runs.
    requestAnimationFrame(() => {
      if (root.isConnected) {
        rememberRenderedMathHeight(view, this.tex, root.getBoundingClientRect().height)
      }
    })
    return root
  }

  ignoreEvent(): boolean {
    return true
  }
}

const renderedMathHeights = new WeakMap<EditorView, Map<string, number>>()

function mathHeightMap(view: EditorView): Map<string, number> {
  let map = renderedMathHeights.get(view)
  if (!map) {
    map = new Map()
    renderedMathHeights.set(view, map)
  }
  return map
}

function rememberRenderedMathHeight(view: EditorView, tex: string, height: number): void {
  if (!Number.isFinite(height) || height <= 0) return
  mathHeightMap(view).set(tex, height)
}

function measureMathProbe(view: EditorView, tex: string): number {
  const result = renderMath(tex, true)
  if (result.error) return 0
  const probe = document.createElement('div')
  probe.className = 'md-body md-live-block md-math-block-widget'
  probe.style.position = 'absolute'
  probe.style.left = '-100000px'
  probe.style.top = '0'
  probe.style.visibility = 'hidden'
  probe.style.pointerEvents = 'none'
  probe.style.width = `${Math.max(120, view.contentDOM.clientWidth)}px`
  probe.innerHTML = `<div class="md-math-block">${result.html}</div>`
  view.contentDOM.appendChild(probe)
  const height = probe.getBoundingClientRect().height
  probe.remove()
  return height
}

class TaskCheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super()
  }

  eq(other: TaskCheckboxWidget): boolean {
    return this.checked === other.checked
  }

  toDOM(): HTMLElement {
    const wrapper = document.createElement('span')
    wrapper.className = 'cm-md-task-checkbox'
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.disabled = true
    input.checked = this.checked
    input.tabIndex = -1
    input.setAttribute('aria-label', this.checked ? '已完成' : '未完成')
    wrapper.appendChild(input)
    return wrapper
  }

  ignoreEvent(): boolean {
    return true
  }
}

class RenderedMarkdownBlock extends WidgetType {
  constructor(
    readonly source: string,
    readonly options: LivePreviewOptions,
  ) {
    super()
  }

  eq(other: RenderedMarkdownBlock): boolean {
    return (
      this.source === other.source
      && this.options.documentPath === other.options.documentPath
      && this.options.home === other.options.home
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const root = document.createElement('div')
    root.className = 'md-body md-live-block'
    root.dataset.testid = 'markdown-live-block'
    root.innerHTML = renderMarkdown(this.source)
    const cleanup = hydrateMarkdownDom(root, {
      documentPath: this.options.documentPath,
      home: this.options.home,
      workspaceRoot: this.options.workspaceRoot,
      onOpenPath: this.options.onOpenPath,
      onOpenFragment: this.options.onOpenFragment,
      onLinkError: this.options.onLinkError,
    })
    ;(root as CleanupElement).__awsCleanup = cleanup
    widgetClickToSource(view, root)
    return root
  }

  destroy(dom: HTMLElement): void {
    cleanupWidget(dom)
  }

  ignoreEvent(): boolean {
    return true
  }
}

class InlineImageWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly options: LivePreviewOptions,
  ) {
    super()
  }

  eq(other: InlineImageWidget): boolean {
    return (
      this.source === other.source
      && this.options.documentPath === other.options.documentPath
      && this.options.home === other.options.home
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const root = document.createElement('span')
    root.className = 'cm-md-inline-image-widget'
    root.dataset.testid = 'markdown-live-image'
    root.innerHTML = renderMarkdownInline(this.source)
    const cleanup = hydrateMarkdownDom(root, {
      documentPath: this.options.documentPath,
      home: this.options.home,
      workspaceRoot: this.options.workspaceRoot,
      onOpenPath: this.options.onOpenPath,
      onOpenFragment: this.options.onOpenFragment,
      onLinkError: this.options.onLinkError,
    })
    ;(root as CleanupElement).__awsCleanup = cleanup
    widgetClickToSource(view, root)
    return root
  }

  destroy(dom: HTMLElement): void {
    cleanupWidget(dom)
  }

  ignoreEvent(): boolean {
    return true
  }
}

class WikiLinkWidget extends WidgetType {
  constructor(
    readonly link: WikiLink,
    readonly options: LivePreviewOptions,
  ) {
    super()
  }

  eq(other: WikiLinkWidget): boolean {
    return this.link.raw === other.link.raw
      && this.link.embed === other.link.embed
      && this.options.documentPath === other.options.documentPath
  }

  toDOM(view: EditorView): HTMLElement {
    const holder = document.createElement('span')
    holder.className = 'cm-md-wikilink-widget'
    holder.innerHTML = wikiLinkMarkup(this.link)
    const linkElement = holder.firstElementChild as HTMLElement | null
    if (!linkElement) return holder
    linkElement.addEventListener('mousedown', (event) => {
      if ((event as MouseEvent).button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      void resolveWikiLink(
        this.link,
        this.options.documentPath,
        this.options.home,
        this.options.workspaceRoot ?? this.options.home,
      )
        .then((resolved) => {
          if (!this.link.targetPath && resolved.fragment) {
            this.options.onOpenFragment?.(resolved.fragment)
          } else {
            this.options.onOpenPath?.(resolved.path, resolved.fragment)
          }
        })
        .catch((error: unknown) => {
          this.options.onLinkError?.(error instanceof Error ? error.message : String(error))
        })
      view.focus()
    })
    return holder
  }

  ignoreEvent(): boolean {
    return true
  }
}

class WikiEmbedWidget extends WidgetType {
  constructor(
    readonly link: WikiLink,
    readonly block: boolean,
    readonly options: LivePreviewOptions,
  ) {
    super()
  }

  eq(other: WikiEmbedWidget): boolean {
    return this.link.raw === other.link.raw
      && this.block === other.block
      && this.options.documentPath === other.options.documentPath
  }

  toDOM(view: EditorView): HTMLElement {
    const root = document.createElement(this.block ? 'div' : 'span')
    root.className = `${this.block ? 'md-body md-live-block ' : ''}cm-md-wiki-embed-widget`
    root.innerHTML = wikiLinkMarkup(this.link)
    const cleanup = hydrateMarkdownDom(root, {
      documentPath: this.options.documentPath,
      home: this.options.home,
      workspaceRoot: this.options.workspaceRoot,
      onOpenPath: this.options.onOpenPath,
      onOpenFragment: this.options.onOpenFragment,
      onLinkError: this.options.onLinkError,
    })
    ;(root as CleanupElement).__awsCleanup = cleanup
    root.addEventListener('mousedown', (event) => {
      if ((event as MouseEvent).button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      view.focus()
    })
    return root
  }

  destroy(dom: HTMLElement): void {
    cleanupWidget(dom)
  }

  ignoreEvent(): boolean {
    return true
  }
}

class MathPreviewTooltip implements TooltipView {
  readonly dom: HTMLElement
  private rendered = ''

  constructor(
    tex: string,
    display: boolean,
    private readonly getActive: (state: EditorState) => ActiveMath | undefined,
  ) {
    this.dom = document.createElement('div')
    this.dom.className = 'md-math-preview-popover'
    this.dom.dataset.testid = 'markdown-math-preview'
    this.dom.setAttribute('role', 'status')
    this.dom.setAttribute('aria-live', 'polite')
    this.render(tex, display)
  }

  private render(tex: string, display: boolean): void {
    const key = `${display ? 'D' : 'I'}:${tex}`
    if (this.rendered === key) return
    this.rendered = key
    const result = renderMath(tex, display)
    const heading = document.createElement('div')
    heading.className = 'md-math-preview-label'
    heading.textContent = display ? '公式预览 · 独立公式' : '公式预览 · 行内公式'
    const body = document.createElement('div')
    body.className = 'md-math-preview-body'
    if (result.error) {
      const error = document.createElement('div')
      error.className = 'md-math-preview-error'
      error.textContent = result.error
      body.appendChild(error)
    } else {
      body.innerHTML = result.html
    }
    this.dom.replaceChildren(heading, body)
  }

  update(update: ViewUpdate): void {
    const active = this.getActive(update.state)
    if (active) this.render(active.tex, active.display)
  }
}

function selectionTouches(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some((range) => range.from <= to && range.to >= from)
}

function insideMath(mathRanges: MathRange[], node: SyntaxNode): boolean {
  return mathRanges.some((math) => node.from >= math.from && node.to <= math.to && node.to > node.from)
}

function insideRanges(ranges: TextRange[], node: SyntaxNode): boolean {
  return ranges.some((range) => node.from >= range.from && node.to <= range.to && node.to > node.from)
}

function directChildren(node: SyntaxNode, ...names: string[]): SyntaxNode[] {
  const children: SyntaxNode[] = []
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (names.length === 0 || names.includes(child.name)) children.push(child)
  }
  return children
}

function excludedMathRanges(tree: ReturnType<typeof markdownLanguage.parser.parse>): TextRange[] {
  const ranges: TextRange[] = []
  const excluded = new Set([
    'InlineCode',
    'FencedCode',
    'CodeBlock',
    'CodeInfo',
    'CodeText',
    'URL',
    'HTMLBlock',
  ])
  const walk = (node: SyntaxNode): void => {
    if (excluded.has(node.name)) {
      ranges.push({ from: node.from, to: node.to })
      return
    }
    for (let child = node.firstChild; child; child = child.nextSibling) walk(child)
  }
  walk(tree.topNode)
  return ranges
}

/** Exported for focused unit tests of decoration geometry. */
export function analyzeMarkdown(source: string): MarkdownTreeAnalysis {
  const tree = markdownLanguage.parser.parse(source)
  return {
    tree,
    mathRanges: findMathRanges(source, excludedMathRanges(tree)),
  }
}

function lineClassFor(nodeName: string): string | null {
  const match = /^ATXHeading([1-6])$/.exec(nodeName)
  return match ? `cm-md-heading cm-md-h${match[1]}` : null
}

function addLineDecoration(
  ranges: Range<Decoration>[],
  state: EditorState,
  from: number,
  to: number,
  className: string,
): void {
  if (to <= from) return
  const firstLine = state.doc.lineAt(from)
  const lastLine = state.doc.lineAt(Math.max(from, to - 1))
  for (let lineNumber = firstLine.number; lineNumber <= lastLine.number; lineNumber++) {
    ranges.push(Decoration.line({ class: className }).range(state.doc.line(lineNumber).from))
  }
}

function lineBoundaries(state: EditorState, from: number, to: number): { from: number; to: number } {
  const firstLine = state.doc.lineAt(from)
  const lastLine = state.doc.lineAt(Math.max(from, to - 1))
  return { from: firstLine.from, to: lastLine.to }
}

/** Exported for focused unit tests of decoration geometry. */
export function createLivePreviewState(state: EditorState, analysis: MarkdownTreeAnalysis, options: LivePreviewOptions): LivePreviewState {
  const source = state.doc.toString()
  const mathRanges = analysis.mathRanges
  const ranges: Range<Decoration>[] = []
  const activeRanges: MathRange[] = []
  const activeDisplayMath: TextRange[] = []
  const inactiveBlocks: TextRange[] = []

  for (const math of mathRanges) {
    const active = selectionTouches(state, math.from, math.to)
    if (active) {
      activeRanges.push(math)
      if (math.block) {
        activeDisplayMath.push({ from: math.from, to: math.to })
      }
      continue
    }
    const tex = source.slice(math.contentFrom, math.contentTo)
    const result = renderMath(tex, math.display)
    if (result.error) {
      ranges.push(Decoration.mark({ class: 'cm-md-math-unrendered' }).range(math.from, math.to))
      continue
    }
    if (math.block) {
      const boundaries = lineBoundaries(state, math.from, math.to)
      inactiveBlocks.push(boundaries)
      const leadingWhitespace = tex.length - tex.trimStart().length
      ranges.push(
        Decoration.replace({
          widget: new MathBlockWidget(tex, result.html, math.contentFrom + leadingWhitespace),
          block: true,
        }).range(boundaries.from, boundaries.to),
      )
    } else {
      const leadingWhitespace = tex.length - tex.trimStart().length
      ranges.push(
        Decoration.replace({
          widget: new MathWidget(tex, math.display, result.html, math.contentFrom + leadingWhitespace),
        })
          .range(math.from, math.to),
      )
    }
  }

  const wikiRanges = findWikiRanges(source, [
    ...excludedMathRanges(analysis.tree),
    ...mathRanges,
  ])
  for (const wiki of wikiRanges) {
    if (selectionTouches(state, wiki.from, wiki.to)) continue
    if (!wiki.link.embed) {
      ranges.push(
        Decoration.replace({
          widget: new WikiLinkWidget(wiki.link, options),
        }).range(wiki.from, wiki.to),
      )
      continue
    }
    const firstLine = state.doc.lineAt(wiki.from)
    const lastLine = state.doc.lineAt(Math.max(wiki.from, wiki.to - 1))
    const wholeLine = source.slice(firstLine.from, wiki.from).trim() === ''
      && source.slice(wiki.to, lastLine.to).trim() === ''
    if (wholeLine) {
      const boundaries = { from: firstLine.from, to: lastLine.to }
      inactiveBlocks.push(boundaries)
      ranges.push(
        Decoration.replace({
          widget: new WikiEmbedWidget(wiki.link, true, options),
          block: true,
        }).range(boundaries.from, boundaries.to),
      )
    } else {
      ranges.push(
        Decoration.replace({
          widget: new WikiEmbedWidget(wiki.link, false, options),
        }).range(wiki.from, wiki.to),
      )
    }
  }

  const walkInline = (node: SyntaxNode): void => {
    if (node.name === 'Document') {
      for (const child of directChildren(node)) walkInline(child)
      return
    }
    if (insideMath(mathRanges, node)) return
    if (insideRanges(wikiRanges, node)) return
    const active = selectionTouches(state, node.from, node.to)

    const headingClass = lineClassFor(node.name)
    if (headingClass) {
      addLineDecoration(ranges, state, node.from, node.to, headingClass)
      const headerMark = node.getChild('HeaderMark')
      if (headerMark && !active) {
        const trailingSpace = source[headerMark.to] === ' ' || source[headerMark.to] === '\t' ? 1 : 0
        ranges.push(Decoration.replace({}).range(headerMark.from, headerMark.to + trailingSpace))
      }
      for (const child of directChildren(node)) walkInline(child)
      return
    }

    if (node.name === 'Blockquote') {
      addLineDecoration(ranges, state, node.from, node.to, 'cm-md-quote-line')
      if (!active) {
        // Lezer only attaches the first line's QuoteMark directly to the
        // Blockquote. Continuation markers live inside its Paragraph (and
        // nested inline containers), so walking direct children alone leaves
        // the second and later lines' ">" visible in Live Preview. Nested
        // Blockquotes are skipped here and handled by their own visit below.
        const hideQuoteMarks = (parent: SyntaxNode): void => {
          for (const child of directChildren(parent)) {
            if (child.name === 'Blockquote') continue
            if (child.name === 'QuoteMark') {
              const trailingSpace = source[child.to] === ' ' ? 1 : 0
              ranges.push(Decoration.replace({}).range(child.from, child.to + trailingSpace))
              continue
            }
            hideQuoteMarks(child)
          }
        }
        hideQuoteMarks(node)
      }
      for (const child of directChildren(node)) walkInline(child)
      return
    }

    if (node.name === 'FencedCode' || node.name === 'CodeBlock') {
      if (node.parent?.name === 'Document' && !active) {
        const boundaries = lineBoundaries(state, node.from, node.to)
        inactiveBlocks.push(boundaries)
        ranges.push(
          Decoration.replace({
            widget: new RenderedMarkdownBlock(source.slice(node.from, node.to), options),
            block: true,
          }).range(boundaries.from, boundaries.to),
        )
        return
      }
      addLineDecoration(ranges, state, node.from, node.to, 'cm-md-codeblock')
      return
    }

    if (node.name === 'Table') {
      if (node.parent?.name === 'Document' && !active) {
        const boundaries = lineBoundaries(state, node.from, node.to)
        inactiveBlocks.push(boundaries)
        ranges.push(
          Decoration.replace({
            widget: new RenderedMarkdownBlock(source.slice(node.from, node.to), options),
            block: true,
          }).range(boundaries.from, boundaries.to),
        )
      }
      return
    }

    if (node.name === 'HorizontalRule') {
      if (node.parent?.name === 'Document' && !active) {
        const boundaries = lineBoundaries(state, node.from, node.to)
        inactiveBlocks.push(boundaries)
        ranges.push(
          Decoration.replace({
            widget: new RenderedMarkdownBlock(source.slice(node.from, node.to), options),
            block: true,
          }).range(boundaries.from, boundaries.to),
        )
      }
      return
    }

    if (node.name === 'Image') {
      if (!active && renderMarkdownInline(source.slice(node.from, node.to)).includes('<img')) {
        ranges.push(
          Decoration.replace({
            widget: new InlineImageWidget(source.slice(node.from, node.to), options),
          }).range(node.from, node.to),
        )
      }
      return
    }

    if (node.name === 'TaskMarker') {
      if (!active) {
        ranges.push(
          Decoration.replace({
            widget: new TaskCheckboxWidget(/\[[xX]\]/.test(source.slice(node.from, node.to))),
          }).range(node.from, node.to),
        )
      }
      return
    }

    if (node.name === 'InlineCode') {
      const marks = directChildren(node, 'CodeMark')
      if (marks.length >= 2) {
        if (!active) {
          for (const mark of marks) ranges.push(Decoration.replace({}).range(mark.from, mark.to))
        }
        ranges.push(
          Decoration.mark({ class: 'cm-md-inline-code' }).range(marks[0].to, marks[marks.length - 1].from),
        )
      }
      return
    }

    if (node.name === 'StrongEmphasis' || node.name === 'Emphasis' || node.name === 'Strikethrough') {
      const markerName = node.name === 'Strikethrough' ? 'StrikethroughMark' : 'EmphasisMark'
      const marks = directChildren(node, markerName)
      if (marks.length >= 2) {
        if (!active) {
          for (const mark of marks) ranges.push(Decoration.replace({}).range(mark.from, mark.to))
        }
        const className = node.name === 'StrongEmphasis'
          ? 'cm-md-strong'
          : node.name === 'Emphasis'
            ? 'cm-md-em'
            : 'cm-md-strike'
        ranges.push(
          Decoration.mark({ class: className }).range(marks[0].to, marks[marks.length - 1].from),
        )
      }
      for (const child of directChildren(node)) walkInline(child)
      return
    }

    if (node.name === 'Link') {
      const marks = directChildren(node, 'LinkMark')
      const labelStart = marks[0]?.to
      const labelEnd = marks[1]?.from
      const destination = node.getChild('URL') ?? node.getChild('LinkDestination')
      const href = destination ? source.slice(destination.from, destination.to).replace(/^<|>$/g, '') : ''
      if (!active && marks.length >= 2 && labelStart !== undefined && labelEnd !== undefined && labelEnd >= labelStart) {
        if (href) {
          ranges.push(
            Decoration.mark({
              class: 'cm-md-link',
              attributes: { 'data-md-href': href, title: href },
            }).range(labelStart, labelEnd),
          )
        }
        for (const child of directChildren(node)) {
          if (child.name === 'LinkMark' || child.name === 'URL') {
            ranges.push(Decoration.replace({}).range(child.from, child.to))
          }
        }
      }
      for (const child of directChildren(node)) {
        if (child.name !== 'LinkMark' && child.name !== 'URL') walkInline(child)
      }
      return
    }

    if (node.name === 'Autolink') {
      const url = node.getChild('URL')
      if (url && !active) {
        for (const mark of directChildren(node, 'LinkMark')) {
          ranges.push(Decoration.replace({}).range(mark.from, mark.to))
        }
        const href = source.slice(url.from, url.to)
        ranges.push(
          Decoration.mark({
            class: 'cm-md-link',
            attributes: { 'data-md-href': href, title: href },
          }).range(url.from, url.to),
        )
      }
      return
    }

    if (node.name === 'ListMark') {
      ranges.push(Decoration.mark({ class: 'cm-md-list-mark' }).range(node.from, node.to))
      return
    }

    for (const child of directChildren(node)) walkInline(child)
  }
  for (const top of directChildren(analysis.tree.topNode)) walkInline(top)

  let activeMath: ActiveMath | undefined
  for (const range of state.selection.ranges) {
    const active = activeMathRange(activeRanges, range)
    if (!active) continue
    activeMath = {
      tex: source.slice(active.contentFrom, active.contentTo).trim(),
      display: active.display,
      from: active.from,
      to: active.to,
    }
    break
  }

  return {
    analysis,
    activeMath,
    activeDisplayMath,
    decorations: Decoration.set(ranges, true),
    inactiveBlocks,
  }
}

const setMathGuardEffect = StateEffect.define<Record<number, number>>()

/**
 * Reserve the last rendered footprint while display-math source is revealed.
 * The guard is a minimum line padding applied through a CodeMirror line
 * decoration (the editor owns that DOM style; direct line.style writes are
 * overwritten by its rendering pass). Extra source lines/wrapping grow
 * naturally. When the caret leaves, the formula renders again and the next
 * measurement replaces the baseline.
 */
class MathHeightGuard {
  private readonly targets = new Map<number, number>()
  private frame = 0
  private observer: ResizeObserver | null = null
  private lastWidth = 0

  constructor(
    private readonly view: EditorView,
    private readonly field: StateField<LivePreviewState>,
    private readonly guardField: StateField<Record<number, number>>,
    private readonly effect: StateEffectType<Record<number, number>>,
  ) {
    this.lastWidth = view.contentDOM.clientWidth
    this.schedule()
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => {
        const width = this.view.contentDOM.clientWidth
        if (width === this.lastWidth) return
        this.lastWidth = width
        this.targets.clear()
        this.schedule()
      })
      this.observer.observe(view.contentDOM)
    }
  }

  update(update: ViewUpdate): void {
    if (update.transactions.some((transaction) => transaction.reconfigured)) {
      this.targets.clear()
      mathHeightMap(this.view).clear()
    }
    if (
      update.docChanged
      || update.selectionSet
      || update.viewportChanged
      || update.geometryChanged
      || update.transactions.some((transaction) =>
        transaction.effects.some((effect) => effect.is(this.effect)))
      || update.transactions.some((transaction) => transaction.reconfigured)
    ) {
      this.schedule()
    }
  }

  destroy(): void {
    cancelAnimationFrame(this.frame)
    this.observer?.disconnect()
  }

  private schedule(): void {
    cancelAnimationFrame(this.frame)
    this.frame = requestAnimationFrame(() => {
      try {
        this.measure()
      } catch (error) {
        console.warn('[agent-work-studio] math height guard:', error)
      }
    })
  }

  private lineElement(pos: number): HTMLElement | null {
    const dom = this.view.domAtPos(pos).node
    const element = dom instanceof HTMLElement ? dom : dom.parentElement
    return element?.closest<HTMLElement>('.cm-line') ?? null
  }

  private measure(): void {
    // Refresh cached rendered heights from any currently visible widgets.
    for (const widget of this.view.contentDOM.querySelectorAll<HTMLElement>(
      '.md-math-block-widget[data-math-tex]',
    )) {
      const tex = widget.dataset.mathTex
      if (tex !== undefined) {
        rememberRenderedMathHeight(this.view, tex, widget.getBoundingClientRect().height)
      }
    }
    const state = this.view.state.field(this.field, false)
    const active = state?.activeDisplayMath ?? []
    const activeStarts = new Set(active.map((range) => range.from))
    for (const start of [...this.targets.keys()]) {
      if (!activeStarts.has(start)) this.targets.delete(start)
    }
    const currentGuards = this.view.state.field(this.guardField, false) ?? {}
    const nextGuards: Record<number, number> = {}
    for (const range of active) {
      const first = this.lineElement(range.from)
      const last = this.lineElement(Math.max(range.from, range.to - 1))
      if (!first || !last) continue
      const currentPadding = currentGuards[range.from] ?? 0
      const natural = last.getBoundingClientRect().bottom
        - first.getBoundingClientRect().top
        - currentPadding
      let target = this.targets.get(range.from)
      if (target === undefined) {
        const math = state?.analysis.mathRanges.find(
          (candidate) => candidate.from === range.from,
        )
        const tex = math
          ? this.view.state.sliceDoc(math.contentFrom, math.contentTo).trim()
          : ''
        target = mathHeightMap(this.view).get(tex) ?? measureMathProbe(this.view, tex)
        this.targets.set(range.from, target)
      }
      const extra = Math.max(0, target - natural)
      if (extra > 0.25) nextGuards[range.from] = Math.round(extra * 1000) / 1000
    }
    if (JSON.stringify(currentGuards) !== JSON.stringify(nextGuards)) {
      this.view.dispatch({ effects: this.effect.of(nextGuards) })
    }
  }
}

function moveLine(
  view: EditorView,
  forward: boolean,
  field: StateField<LivePreviewState>,
): boolean {
  const state = view.state
  if (state.selection.ranges.length !== 1) return false
  const range = state.selection.main
  if (!range.empty) return false
  const moved = view.moveVertically(range, forward)
  if (moved.head === range.head) return false
  // Block widgets (tables, fenced code, display math) hide their source lines.
  // CodeMirror's geometric move skips those ranges, so when it leaps over an
  // untouched block, land on the boundary that reveals that block's source.
  const blocks = state.field(field).inactiveBlocks
  let target = moved.head
  if (forward) {
    let earliest = Number.POSITIVE_INFINITY
    for (const block of blocks) {
      if (block.from > range.head && block.from <= moved.head && block.from < earliest) {
        earliest = block.from
      }
    }
    if (earliest !== Number.POSITIVE_INFINITY) target = earliest
  } else {
    let latest = -1
    for (const block of blocks) {
      if (block.to <= range.head && block.to >= moved.head && block.to > latest) latest = block.to
    }
    if (latest >= 0) target = latest
  }
  view.dispatch({ selection: { anchor: target }, scrollIntoView: true })
  return true
}

/**
 * Obsidian-inspired inline Live Preview over one raw Markdown document.
 * Headings, paragraphs and emphasis keep their rendered typography while the
 * cursor is inside them; only the syntax markers for the touched construct are
 * revealed. Complex blocks (tables, code fences) still expand in place.
 */
export function markdownLivePreview(options: LivePreviewOptions): Extension {
  const stateField = StateField.define<LivePreviewState>({
    create(state) {
      return createLivePreviewState(state, analyzeMarkdown(state.doc.toString()), options)
    },
    update(value, transaction) {
      if (!transaction.docChanged && !transaction.selection) return value
      const analysis = transaction.docChanged
        ? analyzeMarkdown(transaction.state.doc.toString())
        : value.analysis
      return createLivePreviewState(transaction.state, analysis, options)
    },
    provide: (field) => [
      EditorView.decorations.from(field, (value) => value.decorations),
      showTooltip.compute([field], (state): Tooltip | null => {
        const active = state.field(field).activeMath
        if (!active) return null
        return {
          pos: active.from,
          end: active.to,
          above: true,
          strictSide: true,
          clip: false,
          create: () => new MathPreviewTooltip(
            active.tex,
            active.display,
            (nextState) => nextState.field(field).activeMath,
          ),
        }
      }),
    ],
  })

  const guardField = StateField.define<Record<number, number>>({
    create: () => ({}),
    update(value, transaction) {
      let next = value
      for (const effect of transaction.effects) {
        if (effect.is(setMathGuardEffect)) next = effect.value
      }
      return next
    },
  })

  const linkHandler = EditorView.domEventHandlers({
    mousedown(event, view) {
      if (!(event.metaKey || event.ctrlKey)) return false
      const target = event.target instanceof Element ? event.target.closest('.cm-md-link') : null
      if (!(target instanceof HTMLElement) || !view.contentDOM.contains(target)) return false
      const href = target.getAttribute('data-md-href')
      if (!href) return false
      const destination = resolveMarkdownLink(href, options.documentPath, options.home)
      if (!destination) return false
      event.preventDefault()
      if (destination.kind === 'local') {
        options.onOpenPath?.(destination.path, destination.fragment)
      } else if (destination.kind === 'anchor') {
        options.onOpenFragment?.(destination.fragment)
      }
      else window.open(destination.href, '_blank', 'noopener,noreferrer')
      return true
    },
  })

  return [
    stateField,
    guardField,
    EditorView.decorations.compute([stateField, guardField], (state) => {
      const preview = state.field(stateField)
      const guards = state.field(guardField)
      const ranges: Range<Decoration>[] = []
      for (const active of preview.activeDisplayMath) {
        const padding = guards[active.from] ?? 0
        if (padding <= 0.25) continue
        const lastLine = state.doc.lineAt(Math.max(active.from, active.to - 1))
        ranges.push(
          Decoration.line({
            class: 'cm-md-math-height-guard',
            attributes: { style: `padding-bottom:${padding.toFixed(3)}px` },
          }).range(lastLine.from),
        )
      }
      return Decoration.set(ranges, true)
    }),
    ViewPlugin.fromClass(
      class extends MathHeightGuard {
        constructor(view: EditorView) {
          super(view, stateField, guardField, setMathGuardEffect)
        }
      },
    ),
    EditorView.editorAttributes.of({ class: 'cm-markdown-live' }),
    Prec.highest(keymap.of([
      { key: 'ArrowDown', run: (view) => moveLine(view, true, stateField) },
      { key: 'ArrowUp', run: (view) => moveLine(view, false, stateField) },
    ])),
    linkHandler,
  ]
}
