/**
 * Colors read from the user's terminal configuration. This is deliberately
 * independent of xterm's concrete ITheme type so the Host can return it over
 * the plugin API without importing client-only modules.
 */
export interface TerminalThemePalette {
  foreground?: string
  background?: string
  cursor?: string
  cursorAccent?: string
  selectionBackground?: string
  selectionForeground?: string
  selectionInactiveBackground?: string
  black?: string
  red?: string
  green?: string
  yellow?: string
  blue?: string
  magenta?: string
  cyan?: string
  white?: string
  brightBlack?: string
  brightRed?: string
  brightGreen?: string
  brightYellow?: string
  brightBlue?: string
  brightMagenta?: string
  brightCyan?: string
  brightWhite?: string
}

export interface TerminalThemeResponse {
  palette: TerminalThemePalette
  /** Human-readable provenance, for example "Ghostty · Catppuccin Mocha". */
  source: string
}

export const TERMINAL_ANSI_KEYS = [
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
