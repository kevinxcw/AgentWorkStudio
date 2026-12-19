import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (relative: string): string =>
  readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8')

describe('view interaction contracts', () => {
  it('scopes Ctrl+wheel zoom to document, spreadsheet and image windows', () => {
    for (const path of [
      'src/client/ui/panes/ImagePane.tsx',
      'src/client/ui/components/PdfViewer.tsx',
      'src/client/ui/components/SpreadsheetViewer.tsx',
    ]) {
      const source = read(path)
      expect(source).toContain('event.ctrlKey')
      expect(source).toContain('event.key !== \'0\'')
      expect(source).toContain('viewer-zoom-hud')
      expect(source).toContain('updatePaneUi')
    }
    expect(read('src/client/ui/panes/EditorPane.tsx')).not.toContain('event.ctrlKey')
    expect(read('src/client/ui/panes/CodeEditor.tsx')).not.toContain('event.ctrlKey')
    expect(read('src/client/ui/panes/TerminalPane.tsx')).not.toContain('event.ctrlKey')
  })

  it('uses a Nerd Font / CJK terminal fallback stack and renders a DOM scrollbar', () => {
    const source = read('src/client/ui/panes/TerminalPane.tsx')
    expect(source).toContain('JetBrainsMono Nerd Font Mono')
    expect(source).toContain('JetBrainsMonoNL Nerd Font Mono')
    expect(source).toContain('Sarasa Mono SC')
    expect(source).toContain('data-testid="terminal-scrollbar"')
    expect(source).toContain('activeTerminal.scrollToLine')
    expect(source).toContain('window.setInterval(updateScrollbar')
    expect(source).toContain('role="scrollbar"')
    expect(source).not.toContain('onRender(updateScrollbar)')
  })
})
