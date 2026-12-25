import {
  isValidShortcutOverrides,
  shortcutOverridesEqual,
  type ShortcutOverrides,
} from './shortcuts.js'

export const TERMINAL_FONT_FAMILIES = ['auto', 'menlo', 'monospace'] as const
export type TerminalFontFamily = (typeof TERMINAL_FONT_FAMILIES)[number]

export const TERMINAL_SETTINGS_BOUNDS = {
  fontSize: { min: 9, max: 24 },
  scrollback: { min: 1000, max: 32000 },
} as const

/** Preferences shared by both workbench-hosted terminal renderers. */
export interface TerminalSettings {
  fontSize: number
  fontFamily: TerminalFontFamily
  cursorBlink: boolean
  /** Frontend renderer scrollback; backend PTYs are independent. */
  scrollback: number
}

export interface WorkbenchSettings {
  /**
   * Idle time before a workspace that is not on the main canvas loses its
   * frontend views. Zero disables automatic idle hibernation.
   */
  idleUnloadSeconds: number
  terminal: TerminalSettings
  files: {
    /** Initial hidden-file visibility for newly created file windows. */
    showHiddenByDefault: boolean
  }
  /** Per-action overrides; absent actions use platform defaults. */
  shortcuts: ShortcutOverrides
}

export function createDefaultWorkbenchSettings(): WorkbenchSettings {
  return {
    idleUnloadSeconds: 300,
    terminal: {
      fontSize: 13,
      fontFamily: 'auto',
      cursorBlink: true,
      scrollback: 8000,
    },
    files: {
      showHiddenByDefault: false,
    },
    shortcuts: {},
  }
}

export const DEFAULT_WORKBENCH_SETTINGS: Readonly<WorkbenchSettings> = createDefaultWorkbenchSettings()

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function integerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

export function isValidWorkbenchSettings(value: unknown): value is WorkbenchSettings {
  if (!isRecord(value)) return false
  if (
    typeof value.idleUnloadSeconds !== 'number'
    || !Number.isInteger(value.idleUnloadSeconds)
    || value.idleUnloadSeconds < 0
    || value.idleUnloadSeconds > 7 * 24 * 60 * 60
  ) {
    return false
  }
  if (!isRecord(value.terminal) || !isRecord(value.files)) return false
  const terminal = value.terminal
  if (
    !integerInRange(terminal.fontSize, TERMINAL_SETTINGS_BOUNDS.fontSize.min, TERMINAL_SETTINGS_BOUNDS.fontSize.max)
    || !TERMINAL_FONT_FAMILIES.includes(terminal.fontFamily as TerminalFontFamily)
    || typeof terminal.cursorBlink !== 'boolean'
    || !integerInRange(
      terminal.scrollback,
      TERMINAL_SETTINGS_BOUNDS.scrollback.min,
      TERMINAL_SETTINGS_BOUNDS.scrollback.max,
    )
    || typeof value.files.showHiddenByDefault !== 'boolean'
    || !isValidShortcutOverrides(value.shortcuts)
  ) {
    return false
  }
  return true
}

export function workbenchSettingsEqual(left: WorkbenchSettings, right: WorkbenchSettings): boolean {
  return (
    left === right
    || (
      left.idleUnloadSeconds === right.idleUnloadSeconds
      && left.terminal.fontSize === right.terminal.fontSize
      && left.terminal.fontFamily === right.terminal.fontFamily
      && left.terminal.cursorBlink === right.terminal.cursorBlink
      && left.terminal.scrollback === right.terminal.scrollback
      && left.files.showHiddenByDefault === right.files.showHiddenByDefault
      && shortcutOverridesEqual(left.shortcuts, right.shortcuts)
    )
  )
}

export function terminalFontFamilyValue(family: TerminalFontFamily): string {
  if (family === 'menlo') return '"Menlo", "Monaco", "Consolas", monospace'
  if (family === 'monospace') return 'monospace'
  return [
    '"JetBrainsMono Nerd Font Mono"',
    '"JetBrainsMonoNL Nerd Font Mono"',
    '"JetBrains Mono"',
    '"Sarasa Mono SC"',
    '"SFMono-Regular"',
    'Menlo',
    '"Apple Symbols"',
    '"Apple Color Emoji"',
    'Consolas',
    'monospace',
  ].join(', ')
}
