import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import {
  TERMINAL_ANSI_KEYS,
  type TerminalThemePalette,
  type TerminalThemeResponse,
} from '../shared/terminalTheme.js'

const MAX_THEME_FILE_BYTES = 512 * 1024
const MAX_INCLUDE_DEPTH = 8

const SPECIAL_SETTINGS: Record<string, keyof TerminalThemePalette> = {
  background: 'background',
  foreground: 'foreground',
  'cursor-color': 'cursor',
  'cursor-text': 'cursorAccent',
  'selection-background': 'selectionBackground',
  'selection-foreground': 'selectionForeground',
  'selection-inactive-background': 'selectionInactiveBackground',
}

export interface TerminalThemeReadOptions {
  home: string
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  dark?: boolean
}

interface ParseState {
  palette: TerminalThemePalette
  themeName?: string
  visitedConfigs: Set<string>
  visitedThemes: Set<string>
}

function readSmallText(path: string): string | null {
  try {
    const stat = statSync(path)
    if (!stat.isFile() || stat.size > MAX_THEME_FILE_BYTES) return null
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

function unquote(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2 && trimmed[0] === trimmed[trimmed.length - 1]) {
    const quote = trimmed[0]
    if (quote === '"' || quote === "'") return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function expandHome(value: string, home: string): string {
  if (value === '~') return home
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(home, value.slice(2))
  return value
}

function normalizeHex(value: string): string | undefined {
  const color = unquote(value)
  return /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(color) ? color.toLowerCase() : undefined
}

function conditionalColor(value: string, dark: boolean): string | undefined {
  const direct = normalizeHex(value)
  if (direct) return direct
  const parts = value.split(',').map((part) => part.trim()).filter(Boolean)
  for (const part of parts) {
    const match = /^(light|dark)\s*:\s*(.+)$/i.exec(part)
    if (!match) continue
    if ((match[1].toLowerCase() === 'dark') === dark) {
      return normalizeHex(match[2])
    }
  }
  return undefined
}

function themeName(value: string, dark: boolean): string | undefined {
  const raw = unquote(value)
  if (!raw) return undefined
  const entries = raw.split(',').map((part) => part.trim()).filter(Boolean)
  let conditional = false
  for (const entry of entries) {
    const match = /^(light|dark)\s*:\s*(.+)$/i.exec(entry)
    if (!match) continue
    conditional = true
    if ((match[1].toLowerCase() === 'dark') === dark) return match[2].trim()
  }
  return conditional ? undefined : raw
}

function configHome(options: TerminalThemeReadOptions): string {
  const xdg = options.env?.XDG_CONFIG_HOME
  return xdg && isAbsolute(xdg) ? xdg : join(options.home, '.config')
}

function ghosttyConfigPaths(options: TerminalThemeReadOptions): string[] {
  const home = resolve(options.home)
  const platform = options.platform ?? process.platform
  const xdg = options.env?.XDG_CONFIG_HOME
  const paths = [
    xdg && isAbsolute(xdg)
      ? join(xdg, 'ghostty', 'config')
      : join(home, '.config', 'ghostty', 'config'),
  ]
  if (platform === 'darwin') {
    const support = join(home, 'Library', 'Application Support', 'com.mitchellh.ghostty')
    paths.push(join(support, 'config'), join(support, 'config.ghostty'))
  } else if (platform === 'win32') {
    const appData = options.env?.APPDATA ?? join(home, 'AppData', 'Roaming')
    paths.push(join(appData, 'ghostty', 'config'))
  }
  return [...new Set(paths.map((path) => resolve(path)))]
}

function themeDirectories(options: TerminalThemeReadOptions): string[] {
  const home = resolve(options.home)
  const platform = options.platform ?? process.platform
  const env = options.env ?? {}
  const directories: Array<string | undefined> = [
    join(configHome(options), 'ghostty', 'themes'),
    join(home, '.config', 'ghostty', 'themes'),
    join(home, '.local', 'share', 'ghostty', 'themes'),
    env.GHOSTTY_CONFIG_DIR ? join(env.GHOSTTY_CONFIG_DIR, 'themes') : undefined,
    env.GHOSTTY_RESOURCES_DIR ? join(env.GHOSTTY_RESOURCES_DIR, 'themes') : undefined,
  ]
  if (platform === 'darwin') {
    directories.push(
      join(home, 'Library', 'Application Support', 'com.mitchellh.ghostty', 'themes'),
      '/Applications/Ghostty.app/Contents/Resources/ghostty/themes',
      join(home, 'Applications', 'Ghostty.app', 'Contents', 'Resources', 'ghostty', 'themes'),
    )
  } else if (platform === 'linux') {
    directories.push(
      '/usr/share/ghostty/themes',
      '/usr/local/share/ghostty/themes',
      '/snap/ghostty/current/usr/share/ghostty/themes',
    )
  }
  return [...new Set(
    directories
      .filter((path): path is string => typeof path === 'string' && path.length > 0)
      .map((path) => resolve(path)),
  )]
}

function applySetting(
  key: string,
  rawValue: string,
  state: ParseState,
  dark: boolean,
): void {
  const special = SPECIAL_SETTINGS[key]
  if (special) {
    const color = conditionalColor(rawValue, dark)
    if (color) state.palette[special] = color
    return
  }
  if (key !== 'palette') return
  const match = /^(\d+)\s*=\s*(#[0-9a-f]{3,8})$/i.exec(unquote(rawValue))
  if (!match) return
  const index = Number(match[1])
  const ansi = TERMINAL_ANSI_KEYS[index]
  if (ansi) state.palette[ansi] = match[2].toLowerCase()
}

function applyThemeFile(
  requestedName: string,
  options: TerminalThemeReadOptions,
  state: ParseState,
): void {
  const name = requestedName.trim()
  if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) return
  for (const directory of themeDirectories(options)) {
    const path = resolve(directory, name)
    if (state.visitedThemes.has(path)) continue
    const content = readSmallText(path)
    if (content === null) continue
    state.visitedThemes.add(path)
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const equals = trimmed.indexOf('=')
      if (equals < 0) continue
      const key = trimmed.slice(0, equals).trim().toLowerCase()
      if (key === 'theme' || key === 'config-file') continue
      applySetting(key, trimmed.slice(equals + 1).trim(), state, options.dark === true)
    }
    state.themeName = name
    return
  }
}

function parseConfigFile(
  requestedPath: string,
  options: TerminalThemeReadOptions,
  state: ParseState,
  depth: number,
): void {
  if (depth > MAX_INCLUDE_DEPTH) return
  const path = resolve(requestedPath)
  if (state.visitedConfigs.has(path)) return
  const content = readSmallText(path)
  if (content === null) return
  state.visitedConfigs.add(path)
  const dark = options.dark === true
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const equals = trimmed.indexOf('=')
    if (equals < 0) continue
    const key = trimmed.slice(0, equals).trim().toLowerCase()
    const value = trimmed.slice(equals + 1).trim()
    if (key === 'config-file') {
      const optional = value.startsWith('?')
      const entered = unquote(optional ? value.slice(1) : value)
      if (!entered) continue
      const expanded = expandHome(entered, options.home)
      const include = isAbsolute(expanded) ? expanded : resolve(dirname(path), expanded)
      if (optional && readSmallText(include) === null) continue
      parseConfigFile(include, options, state, depth + 1)
      continue
    }
    if (key === 'theme') {
      const selected = themeName(value, dark)
      if (selected) applyThemeFile(selected, options, state)
      continue
    }
    applySetting(key, value, state, dark)
  }
}

/**
 * Read the ANSI palette and UI colors from a local Ghostty configuration.
 * Unknown terminals or unreadable configurations return null so callers can
 * fall back to a readable built-in theme.
 */
export function readTerminalThemeFromSystem(
  options: TerminalThemeReadOptions,
): TerminalThemeResponse | null {
  const normalized: TerminalThemeReadOptions = {
    ...options,
    home: resolve(options.home || homedir()),
  }
  const state: ParseState = {
    palette: {},
    visitedConfigs: new Set(),
    visitedThemes: new Set(),
  }
  let foundConfig = false
  for (const path of ghosttyConfigPaths(normalized)) {
    if (readSmallText(path) === null) continue
    foundConfig = true
    parseConfigFile(path, normalized, state, 0)
  }
  if (!foundConfig || Object.keys(state.palette).length === 0) return null
  return {
    palette: state.palette,
    source: state.themeName ? `Ghostty · ${state.themeName}` : 'Ghostty',
  }
}
