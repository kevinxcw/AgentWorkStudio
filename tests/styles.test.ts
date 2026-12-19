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
})
