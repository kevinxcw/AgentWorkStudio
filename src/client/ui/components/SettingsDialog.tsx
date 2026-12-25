import { useEffect, useRef, useState } from 'react'
import {
  FileCode2,
  FolderTree,
  Keyboard,
  PanelsTopLeft,
  RotateCcw,
  Settings2,
  SquareTerminal,
  X,
} from 'lucide-react'
import {
  SHORTCUT_ACTIONS,
  bindingFromKeyboardEvent,
  clearShortcutOverride,
  detectShortcutPlatform,
  effectiveShortcut,
  findShortcutConflict,
  formatShortcutBinding,
  shortcutActionDefinition,
  type ShortcutActionId,
  type ShortcutActionDefinition,
} from '../../../shared/shortcuts'
import {
  TERMINAL_SETTINGS_BOUNDS,
  type TerminalFontFamily,
  type TerminalSettings,
  type WorkbenchSettings,
} from '../../../shared/workbenchSettings'
import { useWorkbench, useWorkbenchState } from './WorkbenchContext'
import { EditorSettingsControls } from './EditorSettingsButton'

type SectionId = 'workbench' | 'console' | 'editor' | 'files' | 'shortcuts'

const SECTIONS: Array<{
  id: SectionId
  label: string
  description: string
  Icon: typeof Settings2
}> = [
  { id: 'workbench', label: '工作台', description: '空闲卸载', Icon: PanelsTopLeft },
  { id: 'console', label: '控制台', description: '终端显示与缓冲', Icon: SquareTerminal },
  { id: 'editor', label: '编辑器', description: '全局编辑排版', Icon: FileCode2 },
  { id: 'files', label: '文件窗口', description: '新窗口默认值', Icon: FolderTree },
  { id: 'shortcuts', label: '快捷键', description: '录制、开关与冲突', Icon: Keyboard },
]

const IDLE_OPTIONS = [
  { value: 0, label: '从不自动卸载' },
  { value: 30, label: '30 秒' },
  { value: 60, label: '1 分钟' },
  { value: 300, label: '5 分钟（默认）' },
  { value: 900, label: '15 分钟' },
  { value: 1800, label: '30 分钟' },
  { value: 3600, label: '1 小时' },
] as const

const SCROLLBACK_OPTIONS = [1000, 4000, 8000, 16000, 32000] as const

const TERMINAL_FONT_OPTIONS: Array<{ value: TerminalFontFamily; label: string }> = [
  { value: 'auto', label: '自动（Nerd Font 优先）' },
  { value: 'menlo', label: 'Menlo / Monaco' },
  { value: 'monospace', label: '系统等宽' },
]

const SHORTCUT_GROUP_LABELS: Array<{
  group: ShortcutActionDefinition['group']
  label: string
  description: string
}> = [
  { group: 'workspace', label: '工作区', description: '按当前标签的显示顺序；拖动重排后立即跟随。' },
  { group: 'focus', label: '同一工作区焦点', description: '按可见几何位置切换，不离开当前工作区、不循环。' },
  { group: 'window', label: '焦点窗口', description: '仅作用于当前焦点窗口；在文字输入区不抢键。' },
]

function terminalUpdate(
  settings: WorkbenchSettings,
  patch: Partial<TerminalSettings>,
): WorkbenchSettings {
  return {
    ...settings,
    terminal: { ...settings.terminal, ...patch },
  }
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { dispatch } = useWorkbench()
  const settings = useWorkbenchState((state) => state.settings)
  const [section, setSection] = useState<SectionId>('workbench')
  const [recording, setRecording] = useState<ShortcutActionId | null>(null)
  const [shortcutError, setShortcutError] = useState<string | null>(null)
  const panelRef = useRef<HTMLElement>(null)
  const recordingRef = useRef<ShortcutActionId | null>(recording)
  recordingRef.current = recording
  const platform = detectShortcutPlatform()

  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || recordingRef.current) return
      event.preventDefault()
      event.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  useEffect(() => {
    if (!recording) return
    const action = recording
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.key === 'Escape') {
        setRecording(null)
        setShortcutError(null)
        return
      }
      const chord = bindingFromKeyboardEvent(event)
      if (!chord) return
      const conflict = findShortcutConflict(action, chord, settings.shortcuts, platform)
      if (conflict) {
        setShortcutError(
          `「${shortcutActionDefinition(action).label}」不能使用 ${formatShortcutBinding(chord, platform)}：`
          + `已分配给「${shortcutActionDefinition(conflict).label}」。请先修改或禁用另一条。`,
        )
        return
      }
      const current = settings.shortcuts[action]
      dispatch({
        type: 'setWorkbenchSettings',
        settings: {
          ...settings,
          shortcuts: {
            ...settings.shortcuts,
            [action]: { ...(current ?? {}), enabled: true, binding: chord },
          },
        },
      })
      setShortcutError(null)
      setRecording(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [dispatch, platform, recording, settings])

  const updateSettings = (next: WorkbenchSettings) => {
    dispatch({ type: 'setWorkbenchSettings', settings: next })
  }
  const terminal = settings.terminal
  const idleKnown = IDLE_OPTIONS.some((option) => option.value === settings.idleUnloadSeconds)
  const scrollKnown = SCROLLBACK_OPTIONS.includes(
    terminal.scrollback as (typeof SCROLLBACK_OPTIONS)[number],
  )
  const hasShortcutOverrides = Object.keys(settings.shortcuts).length > 0

  const updateShortcutEnabled = (action: ShortcutActionId, enabled: boolean) => {
    const effective = effectiveShortcut(action, settings.shortcuts, platform)
    if (enabled && effective.binding) {
      const conflict = findShortcutConflict(action, effective.binding, settings.shortcuts, platform)
      if (conflict) {
        setShortcutError(
          `无法启用「${shortcutActionDefinition(action).label}」：`
          + `${formatShortcutBinding(effective.binding, platform)} 与「${shortcutActionDefinition(conflict).label}」冲突。`,
        )
        return
      }
    }
    setShortcutError(null)
    updateSettings({
      ...settings,
      shortcuts: {
        ...settings.shortcuts,
        [action]: { ...(settings.shortcuts[action] ?? {}), enabled },
      },
    })
  }

  const resetShortcut = (action: ShortcutActionId) => {
    if (recording === action) setRecording(null)
    setShortcutError(null)
    updateSettings({
      ...settings,
      shortcuts: clearShortcutOverride(settings.shortcuts, action),
    })
  }

  const resetAllShortcuts = () => {
    setRecording(null)
    setShortcutError(null)
    updateSettings({ ...settings, shortcuts: {} })
  }

  return (
    <div className="aws-settings-layer" data-testid="settings-layer">
      <button
        type="button"
        className="aws-settings-scrim"
        aria-label="关闭设置"
        tabIndex={-1}
        onClick={onClose}
      />
      <section
        ref={panelRef}
        className="aws-settings-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="aws-settings-title"
        tabIndex={-1}
        data-testid="settings-dialog"
      >
        <header className="aws-settings-header">
          <div className="aws-settings-title">
            <span className="aws-settings-title-icon"><Settings2 size={17} /></span>
            <div>
              <h2 id="aws-settings-title">工作台设置</h2>
              <p>所有窗口共用同一份设置；修改立即生效并自动保存。</p>
            </div>
          </div>
          <button
            type="button"
            className="aws-settings-close"
            aria-label="关闭设置"
            title="关闭设置"
            data-testid="settings-close"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>
        <div className="aws-settings-body">
          <nav className="aws-settings-nav" aria-label="设置类别">
            {SECTIONS.map(({ id, label, description, Icon }) => (
              <button
                key={id}
                type="button"
                className={`aws-settings-nav-item ${section === id ? 'is-active' : ''}`}
                aria-current={section === id ? 'page' : undefined}
                data-testid={`settings-tab-${id}`}
                onClick={() => {
                  setRecording(null)
                  setShortcutError(null)
                  setSection(id)
                }}
              >
                <Icon size={15} aria-hidden="true" />
                <span>
                  <strong>{label}</strong>
                  <small>{description}</small>
                </span>
              </button>
            ))}
          </nav>
          <div className="aws-settings-content" data-testid={`settings-section-${section}`}>
            {section === 'workbench' && (
              <div className="aws-settings-section">
                <div className="aws-settings-section-heading">
                  <h3>工作台</h3>
                  <p>当前可见工作区不受影响；离开主界面的工作区持续未使用达到时限后，卸载其中的前端窗口内容。</p>
                </div>
                <label className="aws-settings-row">
                  <span>
                    <strong>空闲工作区卸载</strong>
                    <small>再次点开时重新挂载。终端进程、Agent、Session、未保存文档缓冲和编辑撤销栈均保留。</small>
                  </span>
                  <select
                    value={settings.idleUnloadSeconds}
                    data-testid="settings-idle-unload"
                    onChange={(event) => updateSettings({
                      ...settings,
                      idleUnloadSeconds: Number(event.target.value),
                    })}
                  >
                    {!idleKnown && (
                      <option value={settings.idleUnloadSeconds}>{settings.idleUnloadSeconds} 秒</option>
                    )}
                    {IDLE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </label>
                <div className="aws-settings-note">
                  折叠当前窗口会立即卸载它的正文。浏览器窗口卸载后按最后保存的地址重载；网页内临时脚本状态不保留。
                </div>
              </div>
            )}

            {section === 'console' && (
              <div className="aws-settings-section">
                <div className="aws-settings-section-heading">
                  <h3>控制台（终端）</h3>
                  <p>本地终端与 DSH 持久终端共用显示偏好；只改前端渲染，不重启或停止任何终端进程。</p>
                </div>
                <label className="aws-settings-row">
                  <span>
                    <strong>终端字号</strong>
                    <small>重新挂载时按新字号重绘屏幕与历史。</small>
                  </span>
                  <span className="editor-setting-range">
                    <input
                      type="range"
                      min={TERMINAL_SETTINGS_BOUNDS.fontSize.min}
                      max={TERMINAL_SETTINGS_BOUNDS.fontSize.max}
                      step={1}
                      value={terminal.fontSize}
                      data-testid="settings-terminal-font-size"
                      onChange={(event) => updateSettings(terminalUpdate(settings, {
                        fontSize: Number(event.target.value),
                      }))}
                    />
                    <output>{terminal.fontSize}px</output>
                  </span>
                </label>
                <label className="aws-settings-row">
                  <span>
                    <strong>终端字体</strong>
                    <small>自动模式优先 Nerd Font Mono，保证 Powerline 与图标字形。</small>
                  </span>
                  <select
                    value={terminal.fontFamily}
                    data-testid="settings-terminal-font-family"
                    onChange={(event) => updateSettings(terminalUpdate(settings, {
                      fontFamily: event.target.value as TerminalFontFamily,
                    }))}
                  >
                    {TERMINAL_FONT_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </label>
                <label className="aws-settings-row">
                  <span>
                    <strong>前端回滚缓冲</strong>
                    <small>仅控制此工作台重新加载终端时可重建的历史行数；后台 PTY 不受影响。</small>
                  </span>
                  <select
                    value={terminal.scrollback}
                    data-testid="settings-terminal-scrollback"
                    onChange={(event) => updateSettings(terminalUpdate(settings, {
                      scrollback: Number(event.target.value),
                    }))}
                  >
                    {!scrollKnown && (
                      <option value={terminal.scrollback}>{terminal.scrollback} 行</option>
                    )}
                    {SCROLLBACK_OPTIONS.map((value) => (
                      <option key={value} value={value}>{value.toLocaleString('zh-CN')} 行</option>
                    ))}
                  </select>
                </label>
                <label className="aws-settings-check-row">
                  <input
                    type="checkbox"
                    checked={terminal.cursorBlink}
                    data-testid="settings-terminal-cursor-blink"
                    onChange={(event) => updateSettings(terminalUpdate(settings, {
                      cursorBlink: event.target.checked,
                    }))}
                  />
                  <span>
                    <strong>光标闪烁</strong>
                    <small>本地终端和 DSH 终端渲染器同时应用。</small>
                  </span>
                </label>
              </div>
            )}

            {section === 'editor' && (
              <div className="aws-settings-section">
                <div className="aws-settings-section-heading">
                  <h3>编辑器</h3>
                  <p>与编辑器工具栏的「设置」快捷入口读写同一份全局状态；不会修改任何文档内容或未保存状态。</p>
                </div>
                <EditorSettingsControls />
              </div>
            )}

            {section === 'files' && (
              <div className="aws-settings-section">
                <div className="aws-settings-section-heading">
                  <h3>文件窗口</h3>
                  <p>这里是新窗口默认值。每个已打开文件窗口自己的根目录和显示隐藏文件状态仍保存在对应窗口上，不会被全局默认覆盖。</p>
                </div>
                <label className="aws-settings-check-row">
                  <input
                    type="checkbox"
                    checked={settings.files.showHiddenByDefault}
                    data-testid="settings-files-show-hidden"
                    onChange={(event) => updateSettings({
                      ...settings,
                      files: { ...settings.files, showHiddenByDefault: event.target.checked },
                    })}
                  />
                  <span>
                    <strong>新文件窗口默认显示隐藏文件</strong>
                    <small>用于新建窗口入口和随后从「新建窗口」添加的文件目录窗口；现有窗口保持各自的显示设置。</small>
                  </span>
                </label>
                <div className="aws-settings-note">
                  其他窗口的偏好：编辑器字号/字体在上方「编辑器」；终端字号/缓冲在「控制台」；Session、DSH 页面和浏览器页面自身的数据由窗口内容或 DSH 原生设置管理。
                </div>
              </div>
            )}

            {section === 'shortcuts' && (
              <div className="aws-settings-section aws-shortcut-settings">
                <div className="aws-settings-section-heading">
                  <div className="aws-shortcut-heading-line">
                    <div>
                      <h3>快捷键</h3>
                      <p>
                        当前平台：{platform === 'mac' ? 'macOS（⌘ / ⌥）' : 'Windows / Linux（Ctrl / Alt）'}。
                        点击键位后直接按下新组合；Esc 取消录制。只检测工作台内部冲突。
                      </p>
                    </div>
                    <button
                      type="button"
                      className="aws-settings-button"
                      disabled={!hasShortcutOverrides}
                      data-testid="shortcuts-reset-all"
                      onClick={resetAllShortcuts}
                    >
                      <RotateCcw size={12} /> 全部恢复默认
                    </button>
                  </div>
                </div>
                {shortcutError && (
                  <div className="aws-settings-error" role="alert" data-testid="shortcuts-error">
                    {shortcutError}
                  </div>
                )}
                {SHORTCUT_GROUP_LABELS.map((group) => (
                  <section className="aws-shortcut-group" key={group.group}>
                    <header>
                      <h4>{group.label}</h4>
                      <p>{group.description}</p>
                    </header>
                    <div className="aws-shortcut-list">
                      {SHORTCUT_ACTIONS.filter((action) => action.group === group.group).map((action) => {
                        const effective = effectiveShortcut(action.id, settings.shortcuts, platform)
                        const active = recording === action.id
                        const bindingLabel = effective.binding
                          ? formatShortcutBinding(effective.binding, platform)
                          : '未分配'
                        return (
                          <div
                            className={`aws-shortcut-row ${active ? 'is-recording' : ''} ${
                              !effective.enabled ? 'is-disabled' : ''
                            }`}
                            key={action.id}
                            data-testid={`shortcut-row-${action.id}`}
                          >
                            <label className="aws-shortcut-enable" title={effective.enabled ? '点击禁用' : '点击启用'}>
                              <input
                                type="checkbox"
                                checked={effective.enabled}
                                data-testid={`shortcut-enabled-${action.id}`}
                                onChange={(event) => updateShortcutEnabled(action.id, event.target.checked)}
                              />
                              <span>{action.label}</span>
                            </label>
                            <button
                              type="button"
                              className="aws-shortcut-record"
                              aria-label={`${active ? '正在录制' : '录制'}：${action.label}`}
                              data-testid={`shortcut-record-${action.id}`}
                              onClick={() => {
                                setShortcutError(null)
                                setRecording(active ? null : action.id)
                              }}
                            >
                              {active ? '请按下新快捷键…' : (
                                <>
                                  <kbd>{bindingLabel}</kbd>
                                  <span className="aws-shortcut-record-hint">录制</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              className="aws-shortcut-reset"
                              aria-label={`恢复默认：${action.label}`}
                              title="恢复这一条的默认绑定"
                              disabled={!effective.overridden}
                              data-testid={`shortcut-reset-${action.id}`}
                              onClick={() => resetShortcut(action.id)}
                            >
                              <RotateCcw size={12} />
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  </section>
                ))}
                <div className="aws-settings-note">
                  单键和方向键不会从文字输入、代码编辑器、终端或会话输入框抢走；带命令键的工作区切换在被内容消费按键时也会让路。
                </div>
              </div>
            )}
          </div>
        </div>
        <footer className="aws-settings-footer">
          <span>设置随工作台状态持久化，不写入 DSH 凭据或源文件。</span>
          <button
            type="button"
            className="aws-settings-button"
            data-testid="settings-done"
            onClick={onClose}
          >
            完成
          </button>
        </footer>
      </section>
    </div>
  )
}
