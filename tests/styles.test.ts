import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('../src/client/ui/styles.css', import.meta.url), 'utf8')

describe('DSH typography compatibility', () => {
  it('keeps the generic control reset at zero specificity so native button classes win', () => {
    expect(css).toContain(':where(.aws-root) :where(button, input, select, textarea)')
    expect(css).not.toMatch(/(^|\n)\.aws-root (button|input|select|textarea|code)\b/)
  })

  it('inherits the resolved DSH font stack rather than assembling a private one', () => {
    expect(css).toContain('--aws-font: var(--dsw-font-family,')
    expect(css).toContain('font-family: var(--aws-font);')
    expect(css).toContain('--aws-mono: var(--ds-font-family-code,')
  })

  it('uses a contrasting DSH foreground for filled buttons and the mode switch', () => {
    expect(css).toContain(
      '--aws-accent-invert: var(--dsw-alias-label-primary-foreground, light-dark(#fff, #222));',
    )
    // DSH defines brand-primary-invert as the same neutral token as
    // brand-primary, so it is fill-shaped, never text/thumb foreground.
    expect(css).not.toContain('var(--dsw-alias-brand-primary-invert')
  })

  it('never hides the labels of primary topbar buttons at narrow widths', () => {
    const narrow = /@media \(max-width: 1040px\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
    expect(narrow).not.toContain('window-add-button span')
    expect(narrow).not.toContain('exit-workbench-button span')
  })

  it('fills the terminal host with xterm and styles the viewer zoom HUD', () => {
    expect(css).toContain('.aws-root .terminal-host .xterm {')
    expect(css).toContain('.aws-root .terminal-host .xterm-viewport {')
    expect(css).toContain('.aws-root .terminal-host-frame > .terminal-host {')
    expect(css).toContain('position: absolute;')
    expect(css).not.toContain('.aws-root .terminal-scrollbar')
    expect(css).toContain('.aws-root .viewer-zoom-hud')
    expect(css).toContain('--aws-sheet-zoom')
  })
})

describe('DSH desktop chrome integration', () => {
  it('reclaims the empty fullscreen top strip and clears collapsed leading controls', () => {
    expect(css).toContain(
      'padding-top: var(--dsh-frame-chrome-top, var(--dsh-frame-top-clearance, 0px));',
    )
    expect(css).toContain('html[data-fullscreen] .aws-root .workbench-topbar {')
    expect(css).toContain(
      'margin-left: max(10px, var(--dsh-frame-leading-clearance, 10px));',
    )
  })
})
