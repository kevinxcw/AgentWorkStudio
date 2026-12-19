import { Prec, StateField, type EditorState, type Extension, type Range } from '@codemirror/state'
import {
  Decoration,
  EditorView,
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
import { resolveMarkdownLink, renderMarkdown, renderMarkdownInline } from '../../markdown/engine'
import { activeMathRange, findMathRanges, type MathRange, type TextRange } from '../../markdown/mathRanges'
import { renderMath } from '../../markdown/math'
import { hydrateMarkdownDom } from '../../markdown/assets'

interface LivePreviewOptions {
  documentPath: string
  home: string
  onOpenPath?: (path: string) => void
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
  decorations: DecorationSet
  inactiveBlocks: TextRange[]
}

type CleanupElement = HTMLElement & { __awsCleanup?: () => void }

function cleanupWidget(dom: HTMLElement): void {
  ;(dom as CleanupElement).__awsCleanup?.()
}

function widgetClickToSource(view: EditorView, root: HTMLElement, anchor?: number): void {
  root.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return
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
    root.innerHTML = `<div class="md-math-block">${this.mathHtml}</div>`
    widgetClickToSource(view, root, this.editPos)
    return root
  }

  ignoreEvent(): boolean {
    return true
  }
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
      onOpenPath: this.options.onOpenPath,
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
      onOpenPath: this.options.onOpenPath,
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
  const inactiveBlocks: TextRange[] = []

  for (const math of mathRanges) {
    const active = selectionTouches(state, math.from, math.to)
    if (active) {
      activeRanges.push(math)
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

  const walkInline = (node: SyntaxNode): void => {
    if (node.name === 'Document') {
      for (const child of directChildren(node)) walkInline(child)
      return
    }
    if (insideMath(mathRanges, node)) return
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
        for (const mark of directChildren(node, 'QuoteMark')) {
          const trailingSpace = source[mark.to] === ' ' ? 1 : 0
          ranges.push(Decoration.replace({}).range(mark.from, mark.to + trailingSpace))
        }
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
    decorations: Decoration.set(ranges, true),
    inactiveBlocks,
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
      if (destination.kind === 'local') options.onOpenPath?.(destination.path)
      else window.open(destination.href, '_blank', 'noopener,noreferrer')
      return true
    },
  })

  return [
    stateField,
    EditorView.editorAttributes.of({ class: 'cm-markdown-live' }),
    Prec.highest(keymap.of([
      { key: 'ArrowDown', run: (view) => moveLine(view, true, stateField) },
      { key: 'ArrowUp', run: (view) => moveLine(view, false, stateField) },
    ])),
    linkHandler,
  ]
}
