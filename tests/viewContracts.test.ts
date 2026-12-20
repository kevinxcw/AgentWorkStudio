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

  it('uses the DSH Desktop guest lease and never reads Edge profile data', () => {
    const pane = read('src/client/ui/panes/BrowserPane.tsx')
    expect(pane).toContain('dshDesktop')
    expect(pane).toContain('bridge.acquire')
    expect(pane).toContain('onOpenRequested')
    expect(pane).toContain("element.setAttribute('partition', reservation.partition)")
    expect(pane).toContain('about:blank#')
    expect(read('src/client/api.ts')).toContain('browser/open-external')
    expect(pane).not.toContain('localStorage')
    expect(pane).not.toContain('session.fromPartition')
    expect(pane).not.toContain('Login Data')
    expect(pane).not.toContain('Cookies')
    expect(pane).not.toContain('Keychain')

    const host = read('src/host/openUrl.ts')
    expect(host).toContain("args: ['-a', 'Microsoft Edge', url]")
    expect(host).toContain('parseBrowserAddress')
    expect(host).not.toContain('shell: true')
  })

  it('keeps password filling explicit, origin-matched, and non-submitting', () => {
    const pane = read('src/client/ui/panes/BrowserPane.tsx')
    const dialog = read('src/client/ui/components/BrowserDataDialog.tsx')
    expect(pane).toContain('webview.executeJavaScript')
    expect(pane).toContain('browserCredentialOrigin(currentUrlRef.current) !== entry.origin')
    expect(pane).toContain('location.origin !==')
    expect(pane).toContain("new Event('input', { bubbles: true })")
    expect(pane).not.toContain('.submit(')
    expect(pane).not.toContain('.requestSubmit(')
    expect(pane).not.toContain('dispatchKeyEvent')
    expect(dialog).toContain('onFillCredential(entry)')
    expect(dialog).toContain('disabled={Boolean(busy) || !matches}')
    expect(dialog).toContain('不自动提交登录')
    expect(read('src/client/ui/state/workbench.ts')).not.toContain('browserPassword')
  })

  it('keeps browser history and the encrypted vault in the owner-only Host store', () => {
    const host = read('src/host/workbenchHost.ts')
    const store = read('src/host/browserStore.ts')
    const key = read('src/host/vaultKey.ts')
    expect(host).toContain("case 'browser/history/visit'")
    expect(host).toContain("case 'browser/passwords/reveal'")
    expect(host).toContain("join(this.stateDir, 'browser')")
    expect(store).toContain("createCipheriv('aes-256-gcm'")
    expect(store).toContain('cipher.setAAD(VAULT_AAD)')
    expect(store).toContain('mode: 0o600')
    expect(key).toContain("'find-generic-password'")
    expect(key).toContain("'add-generic-password'")
    expect(key).not.toContain('safeStorage')
    expect(read('src/client/ui/styles.css')).toContain('.aws-root .browser-data-layer {')
  })

  it('rolls panes up in place with a bounded CSS transition and keeps their content mounted', () => {
    const pane = read('src/client/ui/components/PaneView.tsx')
    const surface = read('src/client/ui/components/PageSurface.tsx')
    const panel = read('src/client/ui/WorkbenchPanel.tsx')
    const css = read('src/client/ui/styles.css')
    expect(pane).toContain("data-testid={`collapse-button-${paneId}`}")
    expect(pane).toContain("dispatch({ type: 'toggleCollapsed', paneId })")
    expect(pane).toContain('inert={collapsed || closing}')
    expect(pane).toContain('<BrowserPane appId={app.id} paneId={paneId} />')
    expect(pane).not.toContain("type: 'closePane'")
    expect(panel).toContain('if (live?.collapsedPaneIds.includes(paneId))')
    expect(surface).toContain('fullyCollapsedHeight(page.layout, collapsed)')
    expect(surface).toContain("surface.classList.add('is-collapse-animating')")
    expect(surface).toContain("window.matchMedia?.('(prefers-reduced-motion: reduce)')")
    expect(css).toContain('.aws-root .page-surface.is-collapse-animating .split-node > .split-child')
    expect(css).toContain('flex-grow 200ms cubic-bezier(0.22, 0.8, 0.28, 1)')
    expect(css).toContain('.aws-root .page-surface.is-collapse-animating .pane-body > *')
    expect(css).toContain('.aws-root .pane-slot.is-collapsed .pane-body > *')
  })

  it('renders the new-window Sessions in collapsible DSH workspace groups without hidden modes', () => {
    const dialog = read('src/client/ui/components/NewWindowDialog.tsx')
    const panel = read('src/client/ui/WorkbenchPanel.tsx')
    const context = read('src/client/ui/components/WorkbenchContext.tsx')
    const choices = read('src/client/ui/state/sessionChoices.ts')
    const css = read('src/client/ui/styles.css')
    expect(panel).toContain('dsh?.useWorkspaces')
    expect(context).toContain('workspaces?: any')
    expect(dialog).toContain('buildSessionChoiceGroups(sessions, workspaces)')
    expect(dialog).toContain('aria-expanded={expanded}')
    expect(dialog).toContain('aws-session-group-toggle')
    expect(dialog).toContain('availableSessionIds.length === 0')
    expect(choices).toContain("summary?.origin === 'subagent'")
    expect(choices).toContain("summary?.origin === 'side'")
    expect(choices).toContain('pinnedSessionIds')
    expect(choices).toContain('archivedSessionIds')
    expect(choices).toContain("title: '未分组'")
    expect(css).toContain('.aws-root .aws-session-group-toggle {')
    expect(css).toContain('.aws-root .aws-session-group-list {')
  })
})
