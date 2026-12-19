import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '../src/client/markdown/engine'
import { findHeadingOffset, normalizeHeadingText, slugifyHeading } from '../src/client/markdown/headings'
import {
  findWikiRanges,
  parseWikiLink,
  wikiCandidatePaths,
  wikiDisplayText,
} from '../src/client/markdown/wiki'

describe('Obsidian wikilinks and embeds', () => {
  it('renders wikilinks, aliases and image embeds as hydrated placeholders', () => {
    const html = renderMarkdown(
      '[[Note]] [[folder/Other|别名]] [[#标题]] [[Note#Section|阅读]]\n\n![[pics/a.png|300]] ![[Other|嵌入]]\n',
    )
    expect(html).toContain('class="md-wikilink"')
    expect(html).toContain('data-wikilink="Note"')
    expect(html).toContain('data-wikilink="folder%2FOther%7C%E5%88%AB%E5%90%8D"')
    expect(html).toContain('>别名</a>')
    expect(html).toContain('data-wikilink="%23%E6%A0%87%E9%A2%98"')
    expect(html).toContain('>#标题</a>')
    expect(html).toContain('data-wikilink="Note%23Section%7C%E9%98%85%E8%AF%BB"')
    expect(html).toContain('>阅读</a>')
    expect(html).toContain('data-wiki-embed="true"')
    expect(html).toContain('data-aws-wiki-embed="pics%2Fa.png%7C300"')
    expect(html).toContain('data-aws-wiki-embed="Other%7C%E5%B5%8C%E5%85%A5"')
  })

  it('never turns wikilink syntax inside inline code or fenced code into widgets', () => {
    const html = renderMarkdown('`[[Inline]]`\n\n```md\n[[Fenced]] ![[a.png]]\n```\n')
    expect(html).toContain('<code>[[Inline]]</code>')
    expect(html).toContain('[[Fenced]] ![[a.png]]')
    expect(html).not.toContain('class="md-wikilink"')
    expect(html).not.toContain('class="md-wiki-embed"')
  })

  it('parses ordinary, aliased, heading and embedded Obsidian syntax', () => {
    expect(parseWikiLink('Note', false)).toEqual({
      embed: false,
      raw: 'Note',
      targetPath: 'Note',
    })
    expect(parseWikiLink('folder/Note#Section|别名', false)).toMatchObject({
      targetPath: 'folder/Note',
      fragment: 'Section',
      alias: '别名',
    })
    expect(parseWikiLink('#当前标题', false)).toMatchObject({
      targetPath: '',
      fragment: '当前标题',
    })
    expect(parseWikiLink('pics/a.png|300', true)).toMatchObject({
      embed: true,
      targetPath: 'pics/a.png',
      width: 300,
    })
    expect(parseWikiLink('', false)).toBeNull()
    expect(parseWikiLink('a\nb', false)).toBeNull()
  })

  it('scans wiki ranges around code/math exclusions and resolves candidate paths', () => {
    const source = '[[One]] `[[Code]]` $[[Math]]$ ![[Pic.png]] [[Two|alias]]'
    const ranges = findWikiRanges(source, [
      { from: source.indexOf('`[[Code]]`'), to: source.indexOf('`', source.indexOf('`') + 1) + 1 },
      { from: source.indexOf('$[[Math]]$'), to: source.indexOf('$[[Math]]$') + '$[[Math]]$'.length },
    ])
    expect(ranges.map((range) => range.link.raw)).toEqual(['One', 'Pic.png', 'Two|alias'])
    expect(wikiDisplayText(ranges[2].link)).toBe('alias')
    expect(
      wikiCandidatePaths('Note', '/tmp/home/notes/a.md', '/tmp/home', '/tmp/home/vault'),
    ).toEqual([
      '/tmp/home/notes/Note.md',
      '/tmp/home/notes/Note',
      '/tmp/home/vault/Note.md',
      '/tmp/home/vault/Note',
    ])
    expect(
      wikiCandidatePaths('pics/a.png', '/tmp/home/notes/a.md', '/tmp/home', '/tmp/home/vault'),
    ).toEqual([
      '/tmp/home/notes/pics/a.png',
      '/tmp/home/vault/pics/a.png',
    ])
  })
})

describe('heading anchors and Mermaid fences', () => {
  it('adds deterministic unique heading ids and finds ATX headings by text or slug', () => {
    const html = renderMarkdown('# 重复\n\n## 重复\n\n### **Bold** Title\n')
    expect(html).toContain('<h1 id="重复">重复</h1>')
    expect(html).toContain('<h2 id="重复-2">重复</h2>')
    expect(html).toContain('<h3 id="bold-title"><strong>Bold</strong> Title</h3>')
    expect(slugifyHeading('Bold Title!')).toBe('bold-title')
    expect(normalizeHeadingText('  A   B  ')).toBe('a b')
    const source = '# One\n\n## 标题\n\n```\n# Not a heading\n```\n'
    expect(findHeadingOffset(source, 'one')).toBe(0)
    expect(findHeadingOffset(source, '标题')).toBe(source.indexOf('## 标题'))
    expect(findHeadingOffset(source, 'not-a-heading')).toBeNull()
    expect(findHeadingOffset(source, '%E6%A0%87%E9%A2%98')).toBe(source.indexOf('## 标题'))
  })

  it('emits an offline Mermaid placeholder for mermaid fences only', () => {
    const html = renderMarkdown(
      '```mermaid\ngraph TD\n  A --> B\n```\n\n```js\nconst ok = true\n```\n',
    )
    expect(html).toContain('class="md-mermaid-block"')
    expect(html).toContain('data-testid="markdown-mermaid"')
    expect(html).toContain(encodeURIComponent('graph TD\n  A --> B\n'))
    expect(html).toContain('class="language-js"')
    expect(html.match(/data-aws-mermaid=/g)).toHaveLength(1)
  })

  it('escapes Mermaid source and labels instead of injecting raw HTML', () => {
    const html = renderMarkdown('```mermaid\n<script>alert(1)</script>\n```\n')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })
})
