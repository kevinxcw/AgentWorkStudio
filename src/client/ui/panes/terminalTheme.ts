import type { ITheme } from 'ghostty-web'

/**
 * Ghostty paints to a canvas and therefore needs concrete colors. Resolve them
 * from the same CSS custom properties DSH currently applies to the document.
 */
function resolveColor(host: HTMLElement, token: string, fallback: string): string {
  const probe = document.createElement('span')
  probe.style.position = 'absolute'
  probe.style.visibility = 'hidden'
  probe.style.pointerEvents = 'none'
  probe.style.color = `var(${token})`
  host.append(probe)
  const color = getComputedStyle(probe).color
  probe.remove()
  return color && color !== 'rgba(0, 0, 0, 0)' ? color : fallback
}

export function terminalThemeFor(host: HTMLElement): ITheme {
  const dark = document.body.hasAttribute('data-ds-dark-theme')
  const background = resolveColor(host, '--dsw-alias-bg-base', dark ? '#1b1b1c' : '#f8f4eb')
  const foreground = resolveColor(host, '--dsw-alias-label-primary', dark ? '#f1f1f1' : '#242424')
  const muted = resolveColor(host, '--dsw-alias-label-secondary', dark ? '#b8b8b8' : '#666666')
  const accent = resolveColor(host, '--dsw-alias-brand-primary', foreground)
  return {
    background,
    foreground,
    cursor: accent,
    cursorAccent: background,
    selectionBackground: resolveColor(host, '--dsw-alias-bg-document-selection', muted),
    selectionForeground: foreground,
    black: dark ? resolveColor(host, '--dsw-static-neutral-850', '#2c2c2e') : muted,
    red: resolveColor(host, '--dsw-static-red-500', '#ef4444'),
    green: resolveColor(host, '--dsw-static-green-500', '#22c55e'),
    yellow: resolveColor(host, '--dsw-static-amber-500', '#f59e0b'),
    blue: resolveColor(host, '--dsw-static-blue-500', '#3b82f6'),
    magenta: resolveColor(host, '--dsw-static-violet-400', '#a78bfa'),
    cyan: resolveColor(host, '--dsw-static-deepseek-500', '#14b8a6'),
    white: resolveColor(host, dark ? '--dsw-static-neutral-100' : '--dsw-static-neutral-600', '#d1d5db'),
    brightBlack: resolveColor(host, '--dsw-static-neutral-500', '#777777'),
    brightRed: resolveColor(host, '--dsw-static-red-400', '#f87171'),
    brightGreen: resolveColor(host, '--dsw-static-green-400', '#4ade80'),
    brightYellow: resolveColor(host, '--dsw-static-amber-400', '#fbbf24'),
    brightBlue: resolveColor(host, '--dsw-static-blue-400', '#60a5fa'),
    brightMagenta: resolveColor(host, '--dsw-static-violet-400', '#c4b5fd'),
    brightCyan: resolveColor(host, '--dsw-static-deepseek-400', '#5eead4'),
    brightWhite: resolveColor(host, dark ? '--dsw-static-neutral-00' : '--dsw-static-neutral-900', '#ffffff'),
  }
}
