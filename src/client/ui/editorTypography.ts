import type { CSSProperties } from 'react'
import type { EditorCodeFontFamily, EditorFontFamily, EditorSettings } from '../../shared/editorSettings'

const PROSE_FONTS: Record<EditorFontFamily, string> = {
  system: 'var(--aws-font)',
  sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
  serif: '"Iowan Old Style", Palatino, "Songti SC", SimSun, Georgia, serif',
}

const CODE_FONTS: Record<EditorCodeFontFamily, string> = {
  system: 'var(--aws-mono)',
  menlo: '"SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", monospace',
  consolas: 'Consolas, "Liberation Mono", Menlo, monospace',
}

/** CSS custom properties consumed by all editor modes and rendered Markdown. */
export function editorTypographyStyle(settings: EditorSettings): CSSProperties {
  return {
    '--aws-editor-font-size': `${settings.fontSize}px`,
    '--aws-editor-line-height': String(settings.lineHeight),
    '--aws-editor-font-family': PROSE_FONTS[settings.fontFamily],
    '--aws-editor-code-font-family': CODE_FONTS[settings.codeFontFamily],
  } as CSSProperties
}
