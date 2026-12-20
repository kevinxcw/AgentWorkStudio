import { memo, useEffect, useRef, useState } from 'react'
import { RotateCcw, Settings2, X } from 'lucide-react'
import {
  DEFAULT_EDITOR_SETTINGS,
  EDITOR_SETTINGS_BOUNDS,
  editorSettingsEqual,
  type EditorSettings,
} from '../../../shared/editorSettings'
import { useWorkbench, useWorkbenchState } from './WorkbenchContext'

const PROSE_FONT_OPTIONS = [
  { value: 'system', label: '跟随 DSH' },
  { value: 'sans', label: '无衬线' },
  { value: 'serif', label: '衬线' },
] as const

const CODE_FONT_OPTIONS = [
  { value: 'system', label: '跟随 DSH' },
  { value: 'menlo', label: 'Menlo / Monaco' },
  { value: 'consolas', label: 'Consolas' },
] as const

export const EditorSettingsButton = memo(function EditorSettingsButton() {
  const { dispatch } = useWorkbench()
  const settings = useWorkbenchState((state) => state.editorSettings)
  const [open, setOpen] = useState(false)
  const panelRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!open) return
    panelRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      setOpen(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])

  const update = (patch: Partial<EditorSettings>) => {
    dispatch({ type: 'setEditorSettings', settings: { ...settings, ...patch } })
  }
  const isDefault = editorSettingsEqual(settings, DEFAULT_EDITOR_SETTINGS)

  return (
    <>
      <button
        type="button"
        className="editor-tool-icon-button"
        title="编辑器设置（全局生效）"
        aria-label="编辑器设置"
        aria-expanded={open}
        data-testid="editor-settings-button"
        onClick={() => setOpen(true)}
      >
        <Settings2 size={13} />
        <span>设置</span>
      </button>
      {open && (
        <div className="editor-settings-layer">
          <button
            type="button"
            className="editor-settings-scrim"
            aria-label="关闭编辑器设置"
            tabIndex={-1}
            onClick={() => setOpen(false)}
          />
          <section
            ref={panelRef}
            className="editor-settings-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="aws-editor-settings-title"
            tabIndex={-1}
            data-testid="editor-settings-panel"
          >
            <header className="editor-settings-header">
              <div>
                <h3 id="aws-editor-settings-title">编辑器设置</h3>
                <p>全局生效，所有编辑器与 Markdown 模式共用；不会修改文档。</p>
              </div>
              <button
                type="button"
                className="editor-tool-icon-button editor-settings-close"
                aria-label="关闭编辑器设置"
                title="关闭"
                onClick={() => setOpen(false)}
              >
                <X size={14} />
              </button>
            </header>
            <div className="editor-settings-grid">
              <label className="editor-setting-row">
                <span>正文字体</span>
                <select
                  value={settings.fontFamily}
                  onChange={(event) => update({ fontFamily: event.target.value as EditorSettings['fontFamily'] })}
                  data-testid="editor-settings-font-family"
                >
                  {PROSE_FONT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
              <label className="editor-setting-row">
                <span>代码字体</span>
                <select
                  value={settings.codeFontFamily}
                  onChange={(event) => update({ codeFontFamily: event.target.value as EditorSettings['codeFontFamily'] })}
                  data-testid="editor-settings-code-font"
                >
                  {CODE_FONT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
              <label className="editor-setting-row">
                <span>正文字号</span>
                <span className="editor-setting-range">
                  <input
                    type="range"
                    min={EDITOR_SETTINGS_BOUNDS.fontSize.min}
                    max={EDITOR_SETTINGS_BOUNDS.fontSize.max}
                    step={EDITOR_SETTINGS_BOUNDS.fontSize.step}
                    value={settings.fontSize}
                    onChange={(event) => update({ fontSize: Number(event.target.value) })}
                    data-testid="editor-settings-font-size"
                  />
                  <output>{settings.fontSize}px</output>
                </span>
              </label>
              <label className="editor-setting-row">
                <span>行高</span>
                <span className="editor-setting-range">
                  <input
                    type="range"
                    min={EDITOR_SETTINGS_BOUNDS.lineHeight.min}
                    max={EDITOR_SETTINGS_BOUNDS.lineHeight.max}
                    step={EDITOR_SETTINGS_BOUNDS.lineHeight.step}
                    value={settings.lineHeight}
                    onChange={(event) => update({ lineHeight: Number(event.target.value) })}
                    data-testid="editor-settings-line-height"
                  />
                  <output>{settings.lineHeight.toFixed(2)}</output>
                </span>
              </label>
              <label className="editor-setting-row">
                <span>Tab 宽度</span>
                <select
                  value={settings.tabSize}
                  onChange={(event) => update({ tabSize: Number(event.target.value) })}
                  data-testid="editor-settings-tab-size"
                >
                  <option value={2}>2 个空格</option>
                  <option value={4}>4 个空格</option>
                  <option value={8}>8 个空格</option>
                </select>
              </label>
              <div className="editor-setting-row editor-setting-checks">
                <label>
                  <input
                    type="checkbox"
                    checked={settings.wordWrap}
                    onChange={(event) => update({ wordWrap: event.target.checked })}
                    data-testid="editor-settings-wrap"
                  />
                  自动换行
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={settings.lineNumbers}
                    onChange={(event) => update({ lineNumbers: event.target.checked })}
                    data-testid="editor-settings-line-numbers"
                  />
                  显示行号
                </label>
              </div>
            </div>
            <footer className="editor-settings-footer">
              <span>标题随字号等比缩放，代码块保持等宽字体。</span>
              <button
                type="button"
                className="editor-settings-reset"
                disabled={isDefault}
                onClick={() => dispatch({ type: 'resetEditorSettings' })}
                data-testid="editor-settings-reset"
              >
                <RotateCcw size={12} /> 恢复默认
              </button>
            </footer>
          </section>
        </div>
      )}
    </>
  )
})
