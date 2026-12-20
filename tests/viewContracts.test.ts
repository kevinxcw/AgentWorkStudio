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

  it('keeps PDF zoom off the global-state hot path and swaps finished canvases', () => {
    const source = read('src/client/ui/components/PdfViewer.tsx')
    expect(source).toContain('--pdf-preview-scale')
    expect(source).toContain('schedulePreview')
    expect(source).toContain('scheduleSettle')
    expect(source).toContain('activeSlotRef')
    expect(source).toContain('canvasARef')
    expect(source).toContain('canvasBRef')
    expect(source).toContain('renderedRef')
    // The wheel handler itself must not dispatch state or cancel/render a page.
    const wheelStart = source.indexOf('const onWheel')
    const keyStart = source.indexOf('const onKeyDown', wheelStart)
    expect(wheelStart).toBeGreaterThan(-1)
    expect(source.slice(wheelStart, keyStart)).not.toContain('dispatch(')
    expect(source.slice(wheelStart, keyStart)).not.toContain('setRenderScale')
  })

  it('bridges workbench sidebar opens and preserves DSH terminal fallbacks', () => {
    const bridge = read('src/client/sidebarRightBridge.ts')
    expect(bridge).toContain('fallbackToNativeSidebar')
    expect(bridge).toContain('openDshTerminalWindow')
    expect(bridge).toContain('retainTabs')
    const terminal = read('src/client/ui/panes/DshTerminalPane.tsx')
    expect(terminal).toContain('payload.length === 0')
    expect(terminal).toContain('view.acknowledge(render.revision)')
  })

  it('renders an independent local Edge engine without reading the daily Edge profile', () => {
    const pane = read('src/client/ui/panes/BrowserPane.tsx')
    const surface = read('src/client/ui/panes/BrowserSurface.tsx')
    const engine = read('src/host/remoteBrowser.ts')
    const store = read('src/host/browserStore.ts')
    const keys = read('src/host/vaultKey.ts')
    expect(pane).toContain('streamBrowser')
    expect(pane).toContain('BrowserSurface')
    expect(pane).toContain('BrowserDataDialog')
    expect(pane).not.toContain('dshDesktop')
    expect(pane).not.toContain('bridge.acquire')
    expect(surface).toContain('createImageBitmap')
    expect(surface).toContain("kind: 'mouse'")
    expect(surface).toContain('onCompositionUpdate')
    expect(surface).toContain('browser-input-sink')
    expect(engine).toContain('--headless=new')
    expect(engine).toContain('--remote-debugging-port=0')
    expect(engine).toContain('--user-data-dir=${this.profileDirectory}')
    expect(engine).toContain('Page.startScreencast')
    expect(engine).toContain('Input.dispatchMouseEvent')
    expect(engine).not.toContain("shell: true")
    expect(engine).not.toContain('Login Data')
    expect(engine).not.toContain('Application Support/Microsoft Edge')
    expect(store).toContain('createCipheriv')
    expect(store).toContain('aes-256-gcm')
    expect(store).toContain('credentials.gcm.json')
    expect(store).not.toContain('localStorage')
    expect(keys).toContain('find-generic-password')
    expect(keys).toContain('add-generic-password')
    expect(keys).not.toContain('insecure')
    expect(read('src/client/api.ts')).toContain('browser/open-external')
    expect(read('src/client/api.ts')).toContain('browser/stream')
    const host = read('src/host/openUrl.ts')
    expect(host).toContain("args: ['-a', 'Microsoft Edge', url]")
    expect(host).toContain('parseBrowserAddress')
    expect(host).not.toContain('shell: true')
  })
})
