/**
 * Global editor typography. These values never live in document buffers: they
 * are presentation preferences shared by every editor window and every
 * Markdown view mode.
 */

export const EDITOR_FONT_FAMILIES = ['system', 'sans', 'serif'] as const
export type EditorFontFamily = (typeof EDITOR_FONT_FAMILIES)[number]

export const EDITOR_CODE_FONT_FAMILIES = ['system', 'menlo', 'consolas'] as const
export type EditorCodeFontFamily = (typeof EDITOR_CODE_FONT_FAMILIES)[number]

export const EDITOR_SETTINGS_BOUNDS = {
  fontSize: { min: 11, max: 28, step: 1 },
  lineHeight: { min: 1.25, max: 2.4, step: 0.05 },
  tabSize: { min: 2, max: 8, step: 1 },
} as const

export interface EditorSettings {
  fontFamily: EditorFontFamily
  fontSize: number
  lineHeight: number
  codeFontFamily: EditorCodeFontFamily
  tabSize: number
  wordWrap: boolean
  lineNumbers: boolean
}

export const DEFAULT_EDITOR_SETTINGS: EditorSettings = {
  fontFamily: 'system',
  fontSize: 14,
  lineHeight: 1.75,
  codeFontFamily: 'system',
  tabSize: 2,
  wordWrap: true,
  lineNumbers: false,
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function inRange(value: unknown, range: { min: number; max: number }): value is number {
  return (
    typeof value === 'number'
    && Number.isFinite(value)
    && value >= range.min
    && value <= range.max
  )
}

export function isValidEditorSettings(value: unknown): value is EditorSettings {
  if (!isRecord(value)) return false
  return (
    EDITOR_FONT_FAMILIES.includes(value.fontFamily as EditorFontFamily)
    && EDITOR_CODE_FONT_FAMILIES.includes(value.codeFontFamily as EditorCodeFontFamily)
    && inRange(value.fontSize, EDITOR_SETTINGS_BOUNDS.fontSize)
    && inRange(value.lineHeight, EDITOR_SETTINGS_BOUNDS.lineHeight)
    && inRange(value.tabSize, EDITOR_SETTINGS_BOUNDS.tabSize)
    && Number.isInteger(value.tabSize)
    && typeof value.wordWrap === 'boolean'
    && typeof value.lineNumbers === 'boolean'
  )
}

export function editorSettingsEqual(left: EditorSettings, right: EditorSettings): boolean {
  return (
    left.fontFamily === right.fontFamily
    && left.fontSize === right.fontSize
    && left.lineHeight === right.lineHeight
    && left.codeFontFamily === right.codeFontFamily
    && left.tabSize === right.tabSize
    && left.wordWrap === right.wordWrap
    && left.lineNumbers === right.lineNumbers
  )
}
