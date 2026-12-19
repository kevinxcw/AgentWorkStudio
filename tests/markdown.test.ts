import { describe, expect, it } from 'vitest'
import {
  activeMarkdownBlockIndexes,
  markdownBlocks,
  renderMarkdown,
  resolveLocalMarkdownPath,
  resolveMarkdownLink,
} from '../src/client/markdown/engine'

describe('Markdown renderer', () => {
  it('renders common Markdown plus tables, task lists and strikethrough', () => {
    const html = renderMarkdown(
      '# 标题\n\n- [x] 已完成\n- [ ] 待办\n\n~~删除~~\n\n| 列 | 值 |\n| --- | --- |\n| A | 1 |\n',
    )
    expect(html).toContain('<h1>标题</h1>')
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
    })
    expect(resolveMarkdownLink('https://example.com/docs', doc, '/Users/me')).toEqual({
      kind: 'external',
      href: 'https://example.com/docs',
    })
    expect(resolveMarkdownLink('#heading', doc, '/Users/me')).toBeNull()
  })
})
