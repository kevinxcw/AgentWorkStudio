import { describe, expect, it } from 'vitest'
import {
  activeMarkdownBlockIndexes,
  markdownBlocks,
  renderMarkdown,
  resolveLocalMarkdownPath,
  resolveMarkdownLink,
} from '../src/client/markdown/engine'
import { findMathRanges } from '../src/client/markdown/mathRanges'

describe('Markdown renderer', () => {
  it('renders common Markdown plus tables, task lists and strikethrough', () => {
    const html = renderMarkdown(
      '# 标题\n\n- [x] 已完成\n- [ ] 待办\n\n~~删除~~\n\n| 列 | 值 |\n| --- | --- |\n| A | 1 |\n',
    )
    expect(html).toContain('<h1 id="标题">标题</h1>')
    expect(html).toContain('<table>')
    expect(html).toContain('<s>删除</s>')
    expect(html).toMatch(/type="checkbox"[^>]*checked/)
    expect(html).toMatch(/type="checkbox"[^>]*disabled/)
  })

  it('escapes raw HTML and rejects script-capable links', () => {
    const html = renderMarkdown(
      '<script>alert(1)</script>\n\n[危险](javascript:alert(1)) [安全](https://example.com)\n',
    )
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('href="javascript:')
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
  })

  it('marks local image references for Host-backed hydration while keeping remote images', () => {
    const html = renderMarkdown(
      '![本地](pics/figure%201.png)\n\n![远程](https://example.com/cover.png)\n',
    )
    expect(html).toContain('data-aws-local-image="pics/figure%201.png"')
    expect(html).not.toMatch(/<img[^>]*src="pics/)
    expect(html).toContain('src="https://example.com/cover.png"')
    expect(html).toContain('loading="lazy"')
    expect(html).toContain('referrerpolicy="no-referrer"')
  })
})

describe('Markdown block preview geometry and links', () => {
  it('extracts top-level blocks without consuming their blank separators', () => {
    const source = '# 标题\n\n第一段\n第二行\n\n- 一\n- 二\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n```js\nconst n = 1\n```\n'
    const blocks = markdownBlocks(source)
    expect(blocks.map((block) => source.slice(block.from, block.to))).toEqual([
      '# 标题\n',
      '第一段\n第二行\n',
      '- 一\n- 二\n',
      '| a | b |\n| --- | --- |\n| 1 | 2 |\n',
      '```js\nconst n = 1\n```\n',
    ])
    expect(blocks[0].from).toBe(0)
    expect(blocks[1].from).toBe(source.indexOf('第一段'))
    expect(blocks[0].to).toBeLessThan(blocks[1].from)
  })

  it('reveals the cursor block and every block intersected by a selection', () => {
    const source = 'one\n\ntwo\n\nthree'
    const blocks = markdownBlocks(source)
    expect(blocks).toHaveLength(3)
    const activeAt = (from: number, to = from) =>
      [...activeMarkdownBlockIndexes(blocks, [{ from, to }], source.length)]
    expect(activeAt(0)).toEqual([0])
    expect(activeAt(blocks[1].from)).toEqual([1])
    expect(activeAt(source.length)).toEqual([2])
    expect(activeAt(blocks[0].to)).toEqual([])
    expect(activeAt(1, source.indexOf('three') + 1)).toEqual([0, 1, 2])
  })

  it('resolves relative, parent, home and absolute local paths and external links', () => {
    const doc = '/Users/me/notes/entry.md'
    expect(resolveLocalMarkdownPath('pics/figure%201.png', doc, '/Users/me')).toBe(
      '/Users/me/notes/pics/figure 1.png',
    )
    expect(resolveLocalMarkdownPath('../shared/cover.png?raw=1', doc, '/Users/me')).toBe(
      '/Users/me/shared/cover.png',
    )
    expect(resolveLocalMarkdownPath('~/images/a.png', doc, '/Users/me')).toBe('/Users/me/images/a.png')
    expect(resolveLocalMarkdownPath('/tmp/a.png', doc, '/Users/me')).toBe('/tmp/a.png')
    expect(resolveLocalMarkdownPath('https://example.com/a.png', doc, '/Users/me')).toBeNull()
    expect(resolveLocalMarkdownPath('file:///tmp/a.png', doc, '/Users/me')).toBeNull()
    expect(resolveMarkdownLink('../other.md#heading', doc, '/Users/me')).toEqual({
      kind: 'local',
      path: '/Users/me/other.md',
      fragment: 'heading',
    })
    expect(resolveMarkdownLink('https://example.com/docs', doc, '/Users/me')).toEqual({
      kind: 'external',
      href: 'https://example.com/docs',
    })
    expect(resolveMarkdownLink('#heading', doc, '/Users/me')).toEqual({
      kind: 'anchor',
      fragment: 'heading',
    })
  })
})

describe('LaTeX math', () => {
  it('renders inline and display math to offline MathJax SVG', () => {
    const html = renderMarkdown(
      '行内 $a^2 + b^2 = c^2$ 文本。\n\n$$\n\\frac{a}{b}\n$$\n\n单个 $$x^2$$ 段落。\n',
    )
    expect(html).toContain('class="md-math md-math-inline"')
    expect(html).toContain('class="md-math-block"')
    expect(html).toContain('<mjx-container')
    expect(html).toContain('<svg')
    expect(html).toContain('data-mml-node="mfrac"')
    expect(html).not.toContain('md-math-error')
  })

  it('does not treat code spans, fenced code or escaped dollars as math', () => {
    const html = renderMarkdown(
      '`$inline$`\n\n```tex\n$fenced$\n$$\nblock\n$$\n```\n\n价格是 \\$5，不是公式。\n',
    )
    expect(html).not.toContain('class="md-math')
    expect(html).toContain('<code>$inline$</code>')
    expect(html).toContain('<code class="language-tex">')
    expect(html).toContain('价格是 $5，不是公式。')
  })

  it('reports invalid TeX as inline error markup without throwing', () => {
    const html = renderMarkdown('$\\frac{1}{$\n')
    expect(html).toContain('class="md-math-error"')
    expect(html).toContain('md-math-error') // Error details are available via the title.
    expect(html).not.toContain('<mjx-container')
  })

  it('filters script URLs and passed-through HTML in formulas', () => {
    const html = renderMarkdown(
      '$\\href{javascript:alert(1)}{click}$\n\n$\\htmlClass{owned}{x}$\n\n$\\text{<img src=x onerror=alert(1)>}$\n',
    )
    expect(html).not.toContain('href="javascript:')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('onerror=')
  })

  it('finds inline/display ranges with exact TeX boundaries and ignores escaped dollars', () => {
    const source = 'a $x+y$ b\n\n$$\n\\frac{1}{2}\n$$\n\n\\$5 and $z$'
    const ranges = findMathRanges(source)
    expect(ranges.map((range) => source.slice(range.from, range.to))).toEqual([
      '$x+y$',
      '$$\n\\frac{1}{2}\n$$',
      '$z$',
    ])
    for (const range of ranges) {
      expect(source.slice(range.contentFrom, range.contentTo).trim()).not.toBe('')
    }
    expect(ranges[0]).toMatchObject({ display: false, block: false })
    expect(ranges[1]).toMatchObject({ display: true, block: true })
    expect(findMathRanges('$x$', [{ from: 0, to: 3 }])).toEqual([])
    expect(findMathRanges('$a$ and `$b$`', [{ from: 8, to: 12 }])).toHaveLength(1)
  })
})
