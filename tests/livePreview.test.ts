import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState } from '@codemirror/state'
import {
  analyzeMarkdown,
  createLivePreviewState,
} from '../src/client/ui/panes/markdownLivePreview'

const options = {
  documentPath: '/tmp/home/notes/readme.md',
  home: '/tmp/home',
}

function decorations(source: string, selectionAt: number) {
  const state = EditorState.create({
    doc: source,
    selection: EditorSelection.cursor(selectionAt),
  })
  const preview = createLivePreviewState(state, analyzeMarkdown(source), options)
  const decorations: Array<{ from: number; to: number; spec: any }> = []
  preview.decorations.between(0, source.length + 1, (from, to, value) => {
    decorations.push({ from, to, spec: value.spec })
  })
  return { state, preview, decorations }
}

describe('inline Markdown Live Preview decorations', () => {
  it('keeps heading line typography active and only reveals the marker for the touched heading', () => {
    const source = '# Heading\n\nparagraph'
    const inactive = decorations(source, source.indexOf('paragraph'))
    const headingLines = inactive.decorations.filter((item) => item.spec.class?.includes('cm-md-h1'))
    expect(headingLines.length).toBeGreaterThan(0)
    expect(inactive.decorations.some((item) => item.from === 0 && item.to === 2 && !item.spec.class)).toBe(true)
    expect(inactive.decorations.some((item) => item.from === 0 && item.to === source.indexOf('\n'))).toBe(false)

    const active = decorations(source, 4)
    expect(active.decorations.some((item) => item.spec.class?.includes('cm-md-h1'))).toBe(true)
    expect(active.decorations.some((item) => item.from === 0 && item.to === 2 && !item.spec.class)).toBe(false)
  })

  it('hides every quote marker of a multi-line blockquote away from the caret', () => {
    const source = '> first line\n> second line\n> third line\n\nafter'
    const inactive = decorations(source, source.indexOf('after'))
    const quoteMarks = [...source.matchAll(/>/g)].map((match) => match.index ?? -1)
    for (const at of quoteMarks) {
      expect(inactive.decorations.some(
        (item) => item.from === at
          && item.to === at + 2
          && item.spec.class === undefined
          && item.spec.widget === undefined,
      )).toBe(true)
    }
    expect(inactive.decorations.filter((item) => item.spec.class === 'cm-md-quote-line').length).toBeGreaterThan(0)

    const active = decorations(source, source.indexOf('second line'))
    for (const at of quoteMarks) {
      expect(active.decorations.some((item) => item.from === at && item.to === at + 2 && !item.spec.class)).toBe(false)
    }
  })

  it('hides quote markers for nested and continuation blockquotes', () => {
    const source = '> outer\n> > nested first\n> > nested second\n\noutside'
    const inactive = decorations(source, source.indexOf('outside'))
    for (const match of source.matchAll(/>/g)) {
      const at = match.index ?? -1
      expect(inactive.decorations.some((item) => item.from === at && !item.spec.class)).toBe(true)
    }
  })

  it('hides only emphasis markers away from the cursor and leaves raw markup when editing it', () => {
    const source = 'a **bold** b'
    const inactive = decorations(source, 0)
    expect(inactive.decorations.some((item) => item.from === 2 && item.to === 4 && !item.spec.class)).toBe(true)
    expect(inactive.decorations.some((item) => item.from === 8 && item.to === 10 && !item.spec.class)).toBe(true)
    expect(inactive.decorations.some((item) => item.spec.class === 'cm-md-strong')).toBe(true)

    const active = decorations(source, 6)
    expect(active.decorations.some((item) => item.from === 2 && item.to === 4 && !item.spec.class)).toBe(false)
    expect(active.decorations.some((item) => item.from === 8 && item.to === 10 && !item.spec.class)).toBe(false)
    expect(active.decorations.some((item) => item.spec.class === 'cm-md-strong')).toBe(true)
  })

  it('replaces inactive inline math with a math widget and exposes source plus activeMath while editing', () => {
    const source = 'A $x^2$ B'
    const inactive = decorations(source, 0)
    const math = inactive.decorations.find((item) => item.from === 2 && item.to === 7)
    expect(math?.spec.widget?.constructor.name).toBe('MathWidget')
    expect(math?.spec.block).toBeUndefined()
    expect(inactive.preview.activeMath).toBeUndefined()

    const active = decorations(source, 4)
    expect(active.decorations.some((item) => item.from === 2 && item.to === 7)).toBe(false)
    expect(active.preview.activeMath).toMatchObject({
      tex: 'x^2',
      display: false,
      from: 2,
      to: 7,
    })
  })

  it('renders display math as a block widget only while the caret is outside it', () => {
    const source = 'before\n\n$$\n\\frac{a}{b}\n$$\n\nafter'
    const inactive = decorations(source, 0)
    const math = inactive.decorations.find(
      (item) => item.spec.widget?.constructor.name === 'MathBlockWidget',
    )
    expect(math).toBeDefined()
    expect(math?.spec.block).toBe(true)

    const active = decorations(source, source.indexOf('frac') + 2)
    expect(active.decorations.some((item) => item.spec.widget?.constructor.name === 'MathBlockWidget')).toBe(false)
    expect(active.preview.activeMath).toMatchObject({
      tex: '\\frac{a}{b}',
      display: true,
    })
  })

  it('leaves invalid formulas as source markup instead of creating an error widget', () => {
    const source = 'A $\\frac{1}{$ B'
    const preview = decorations(source, 0)
    expect(preview.preview.activeMath).toBeUndefined()
    expect(preview.decorations.some((item) => item.spec.widget?.constructor.name === 'MathWidget')).toBe(false)
    expect(preview.decorations.some((item) => item.spec.class?.includes('cm-md-math-unrendered'))).toBe(true)
  })

  it('keeps tables as a rendered block until the caret enters their source range', () => {
    const source = '| a | b |\n| --- | --- |\n| 1 | 2 |\n\nafter'
    const inactive = decorations(source, source.indexOf('after'))
    const table = inactive.decorations.find(
      (item) => item.spec.widget?.constructor.name === 'RenderedMarkdownBlock',
    )
    expect(table?.spec.block).toBe(true)
    const active = decorations(source, source.indexOf('1 | 2'))
    expect(active.decorations.some((item) => item.spec.widget?.constructor.name === 'RenderedMarkdownBlock')).toBe(false)
  })

  it('renders wiki links and embeds in place, then reveals raw syntax when the caret enters', () => {
    const source = 'See [[Note|alias]] and ![[Pic.png|300]].'
    const inactive = decorations(source, 0)
    expect(inactive.decorations.some(
      (item) => item.spec.widget?.constructor.name === 'WikiLinkWidget'
        && source.slice(item.from, item.to) === '[[Note|alias]]',
    )).toBe(true)
    expect(inactive.decorations.some(
      (item) => item.spec.widget?.constructor.name === 'WikiEmbedWidget'
        && source.slice(item.from, item.to) === '![[Pic.png|300]]',
    )).toBe(true)

    const active = decorations(source, source.indexOf('Note') + 1)
    expect(active.decorations.some(
      (item) => item.spec.widget?.constructor.name === 'WikiLinkWidget',
    )).toBe(false)
    expect(active.decorations.some(
      (item) => item.spec.widget?.constructor.name === 'WikiEmbedWidget',
    )).toBe(true)
  })

  it('treats a whole-line wiki embed as a block and keeps active display-math ranges for the height guard', () => {
    const source = '![[Other]]\n\nbefore\n\n$$\n\\frac{a}{b}\n$$\n\nafter'
    const embedInactive = decorations(source, source.indexOf('before'))
    const embed = embedInactive.decorations.find(
      (item) => item.spec.widget?.constructor.name === 'WikiEmbedWidget',
    )
    expect(embed?.spec.block).toBe(true)
    expect(embedInactive.preview.inactiveBlocks.some((block) => block.from === 0)).toBe(true)
    const embedActive = decorations(source, 4)
    expect(embedActive.decorations.some(
      (item) => item.spec.widget?.constructor.name === 'WikiEmbedWidget',
    )).toBe(false)

    const outsideMath = decorations(source, 0)
    expect(outsideMath.preview.activeDisplayMath).toEqual([])
    const insideMath = decorations(source, source.indexOf('frac') + 1)
    expect(insideMath.preview.activeDisplayMath).toHaveLength(1)
    expect(insideMath.preview.activeDisplayMath[0]).toMatchObject({
      from: source.indexOf('$$'),
      to: source.indexOf('$$', source.indexOf('$$') + 2) + 2,
    })
  })
})
