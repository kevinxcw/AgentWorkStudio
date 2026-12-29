import type { IDisposable, ITheme, Terminal } from '@xterm/xterm'
import type { TerminalThemePalette } from '../../../shared/terminalTheme'
import { workbenchApi } from '../../api'

const ansiKeys = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightMagenta',
  'brightCyan',
  'brightWhite',
] as const

const specialKeys = ['foreground', 'background', 'cursor'] as const

/**
 * xterm needs concrete colors. Resolve the fallback from the same CSS custom
 * properties DSH currently applies to the document. The Host-provided local
 * terminal palette takes precedence when present.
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

export function mergeTerminalTheme(
  fallback: ITheme,
  local: TerminalThemePalette | null,
): ITheme {
  return local ? { ...fallback, ...local } : fallback
}

export function workbenchThemeIsDark(theme: unknown): boolean {
  const colorScheme = typeof theme === 'object' && theme !== null
    ? (theme as { colorScheme?: unknown }).colorScheme
    : undefined
  if (colorScheme === 'dark') return true
  if (colorScheme === 'light') return false
  return typeof document !== 'undefined' && document.body.hasAttribute('data-ds-dark-theme')
}

const localThemeRequests = new Map<boolean, Promise<TerminalThemePalette | null>>()

/** Fetch the Host's best-effort local-terminal palette once per color scheme. */
export function loadSystemTerminalTheme(dark: boolean): Promise<TerminalThemePalette | null> {
  let request = localThemeRequests.get(dark)
  if (!request) {
    request = workbenchApi.terminalTheme(dark)
      .then((response) => response?.palette ?? null)
      .catch(() => null)
    localThemeRequests.set(dark, request)
  }
  return request
}

/**
 * Apply the terminal's configured default colors plus program OSC overrides.
 * The latter mirrors DSH's own xterm screen so applications that set colors
 * keep them across workbench theme updates and can restore defaults.
 */
export class WorkbenchTerminalTheme implements IDisposable {
  private defaults: ITheme = {}
  private readonly indexed = new Map<number, string>()
  private readonly special = new Map<(typeof specialKeys)[number], string>()
  private readonly subscriptions: IDisposable[]

  constructor(private readonly terminal: Terminal) {
    const observe = (code: number, change: (data: string) => void): IDisposable =>
      terminal.parser.registerOscHandler(code, (data) => {
        change(data)
        return false
      })
    this.subscriptions = [
      observe(4, (data) => {
        const parts = data.split(';')
        for (let index = 0; index + 1 < parts.length; index += 2) {
          const colorIndex = oscIndex(parts[index] ?? '')
          const color = oscColor(parts[index + 1] ?? '')
          if (colorIndex !== undefined && color !== undefined) this.indexed.set(colorIndex, color)
        }
      }),
      observe(104, (data) => {
        if (data === '') this.indexed.clear()
        else {
          for (const part of data.split(';')) {
            const index = oscIndex(part)
            if (index !== undefined) this.indexed.delete(index)
          }
        }
        this.apply()
      }),
      ...specialKeys.flatMap((key, offset) => [
        observe(10 + offset, (data) => {
          for (const [index, part] of data.split(';').entries()) {
            const target = specialKeys[offset + index]
            const color = oscColor(part)
            if (target !== undefined && color !== undefined) this.special.set(target, color)
          }
        }),
        observe(110 + offset, () => {
          this.special.delete(key)
          this.apply()
        }),
      ]),
    ]
  }

  update(defaults: ITheme): void {
    this.defaults = defaults
    this.apply()
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose()
  }

  private apply(): void {
    const theme: ITheme = { ...this.defaults, ...Object.fromEntries(this.special) }
    const extended = [...(this.defaults.extendedAnsi ?? [])]
    for (const [index, color] of this.indexed) {
      if (index < ansiKeys.length) theme[ansiKeys[index]!] = color
      else extended[index - ansiKeys.length] = color
    }
    if (extended.length > 0) theme.extendedAnsi = extended
    this.terminal.options.theme = theme
  }
}

function oscIndex(value: string): number | undefined {
  return /^\d+$/u.test(value) && Number(value) < 256 ? Number(value) : undefined
}

function oscColor(value: string): string | undefined {
  const rgb = /^rgb:([\da-f]{1,4})\/([\da-f]{1,4})\/([\da-f]{1,4})$/iu.exec(value)
  let channels: string[]
  if (rgb !== null) {
    channels = rgb.slice(1)
    if (!channels.every((channel) => channel.length === channels[0]?.length)) return undefined
  } else {
    if (!/^#(?:[\da-f]{3}){1,4}$/iu.test(value)) return undefined
    const width = (value.length - 1) / 3
    channels = [
      value.slice(1, width + 1),
      value.slice(width + 1, 2 * width + 1),
      value.slice(2 * width + 1),
    ]
  }
  return `#${channels.map((channel) => {
    const number = rgb === null
      ? Number.parseInt(channel.padEnd(2, '0').slice(0, 2), 16)
      : Math.round(Number.parseInt(channel, 16) * 255 / (16 ** channel.length - 1))
    return number.toString(16).padStart(2, '0')
  }).join('')}`
}
