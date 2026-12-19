import {
  Prec,
  StateField,
  type EditorState,
  type Extension,
  type Range,
} from '@codemirror/state'
import { Decoration, EditorView, WidgetType, keymap, type DecorationSet } from '@codemirror/view'
import { hydrateMarkdownDom } from '../../markdown/assets'
import {
  activeMarkdownBlockIndexes,
  markdownBlocks,
  renderMarkdown,
  type MarkdownBlock,
} from '../../markdown/engine'

interface LivePreviewOptions {
  documentPath: string
  home: string
  onOpenPath?: (path: string) => void
}

class RenderedMarkdownBlock extends WidgetType {
  constructor(
    readonly block: MarkdownBlock,
    readonly source: string,
    readonly options: LivePreviewOptions,
  ) {
    super()
  }

  eq(other: RenderedMarkdownBlock): boolean {
    return (
      this.block.from === other.block.from
      && this.block.to === other.block.to
      && this.source === other.source
      && this.options.documentPath === other.options.documentPath
      && this.options.home === other.options.home
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const root = document.createElement('div')
    root.className = 'md-body md-live-block'
    root.dataset.testid = 'markdown-live-block'
    root.dataset.mdBlockFrom = String(this.block.from)
    root.innerHTML = renderMarkdown(this.source)
    hydrateMarkdownDom(root, this.options)

    root.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return
      const target = event.target instanceof Element ? event.target : null
      // Reading-like links remain keyboard/command-click usable; an ordinary
      // click enters source editing at the start of this block.
      if (target?.closest('a') && (event.metaKey || event.ctrlKey)) return
      event.preventDefault()
      view.dispatch({
        selection: { anchor: this.block.from },
        scrollIntoView: true,
      })
      view.focus()
    })
    return root
  }

  ignoreEvent(): boolean {
    return true
  }
}

interface LivePreviewState {
  blocks: MarkdownBlock[]
  decorations: DecorationSet
}

function buildDecorations(
  state: EditorState,
  blocks: MarkdownBlock[],
  options: LivePreviewOptions,
): DecorationSet {
  const ranges: Range<Decoration>[] = []
  const active = activeMarkdownBlockIndexes(
    blocks,
    state.selection.ranges.map((range) => ({ from: range.from, to: range.to })),
    state.doc.length,
  )
  blocks.forEach((block, index) => {
    if (active.has(index)) {
      for (let lineNumber = block.startLine + 1; lineNumber <= block.endLine; lineNumber++) {
        if (lineNumber < 1 || lineNumber > state.doc.lines) continue
        const line = state.doc.line(lineNumber)
        if (line.from < block.from || line.from >= block.to) continue
        ranges.push(Decoration.line({ class: 'cm-md-active-block' }).range(line.from))
      }
      return
    }
    ranges.push(
      Decoration.replace({
        widget: new RenderedMarkdownBlock(
          block,
          state.doc.sliceString(block.from, block.to),
          options,
        ),
        block: true,
      }).range(block.from, block.to),
    )
  })
  return Decoration.set(ranges, true)
}

function moveAcrossMarkdownBlocks(
  view: EditorView,
  forward: boolean,
  field: StateField<LivePreviewState>,
): boolean {
  const state = view.state
  if (state.selection.ranges.length !== 1) return false
  const range = state.selection.main
  if (!range.empty) return false
  const blocks = state.field(field).blocks
  if (blocks.length === 0) return false

  const active = activeMarkdownBlockIndexes(
    blocks,
    [{ from: range.from, to: range.to }],
    state.doc.length,
  )
  let targetIndex = -1
  if (active.size === 1) {
    const activeIndex = [...active][0]
    const moved = view.moveVertically(range, forward)
    if (moved.head === range.head) return false
    const movedBlocks = activeMarkdownBlockIndexes(
      blocks,
      [{ from: moved.head, to: moved.head }],
      state.doc.length,
    )
    if (movedBlocks.has(activeIndex)) {
      view.dispatch({ selection: { anchor: moved.head }, scrollIntoView: true })
      return true
    }
    targetIndex = activeIndex + (forward ? 1 : -1)
  } else {
    // A caret on a blank separator line: step into the next/previous block
    // rather than letting CodeMirror skip over replaced blocks.
    if (forward) {
      targetIndex = blocks.findIndex((block) => block.from > range.from)
    } else {
      for (let index = blocks.length - 1; index >= 0; index--) {
        if (blocks[index].to <= range.from) {
          targetIndex = index
          break
        }
      }
    }
  }
  if (targetIndex < 0 || targetIndex >= blocks.length) return false
  const target = blocks[targetIndex]
  const anchor = forward ? target.from : Math.max(target.from, target.to - 1)
  view.dispatch({ selection: { anchor }, scrollIntoView: true })
  return true
}

/**
 * Obsidian-inspired block reveal preview, implemented as decorations over the
 * single raw Markdown document. The cursor's block stays as editable source;
 * all other top-level blocks are replaced in place by rendered widgets.
 */
export function markdownLivePreview(options: LivePreviewOptions): Extension {
  const field = StateField.define<LivePreviewState>({
    create(state) {
      const blocks = markdownBlocks(state.doc.toString())
      return { blocks, decorations: buildDecorations(state, blocks, options) }
    },
    update(value, transaction) {
      if (transaction.docChanged) {
        const blocks = markdownBlocks(transaction.state.doc.toString())
        return {
          blocks,
          decorations: buildDecorations(transaction.state, blocks, options),
        }
      }
      if (transaction.selection) {
        return {
          blocks: value.blocks,
          decorations: buildDecorations(transaction.state, value.blocks, options),
        }
      }
      return value
    },
    provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
  })
  const navigationKeymap = keymap.of([
    {
      key: 'ArrowDown',
      run: (view) => moveAcrossMarkdownBlocks(view, true, field),
    },
    {
      key: 'ArrowUp',
      run: (view) => moveAcrossMarkdownBlocks(view, false, field),
    },
  ])
  return [
    field,
    EditorView.editorAttributes.of({ class: 'cm-markdown-live' }),
    Prec.highest(navigationKeymap),
  ]
}
