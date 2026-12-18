import {
  Braces,
  Boxes,
  Home,
  MessageSquareText,
  Plug,
  Settings,
  Sparkles,
  X,
} from 'lucide-react'
import type { WorkWindow } from '../../../shared/types'
import { useWorkbench } from './WorkbenchContext'

function iconFor(kind: WorkWindow['kind']) {
  switch (kind) {
    case 'home':
      return Home
    case 'session':
      return MessageSquareText
    case 'plugin':
      return Plug
    case 'skill':
      return Sparkles
  }
}

/**
 * Workbench window strip. Every DSH session/plugin/skill opens a new entry;
 * the existing windows stay mounted and interactive when another is opened.
 */
export function TopBar() {
  const { state, dispatch, dshConnection, openDshDialog } = useWorkbench()
  const dshLabel =
    dshConnection.phase === 'connected'
      ? 'DSH 已连接'
      : dshConnection.phase === 'starting'
        ? 'DSH 启动中…'
        : dshConnection.phase === 'checking'
          ? '检测 DSH…'
          : dshConnection.phase === 'needs-auth'
            ? 'DSH 需要登录'
            : dshConnection.phase === 'error'
              ? 'DSH 启动失败'
              : dshConnection.phase === 'offline'
                ? 'DSH 未连接'
                : '连接 DSH'
  const dshStateClass =
    dshConnection.phase === 'connected'
      ? 'is-connected'
      : dshConnection.phase === 'starting' || dshConnection.phase === 'checking'
        ? 'is-pending'
        : dshConnection.phase === 'needs-auth'
          ? 'is-attention'
          : dshConnection.phase === 'error' || dshConnection.phase === 'offline'
            ? 'is-problem'
            : ''

  return (
    <header className="topbar" aria-label="工作台工具栏">
      <div className="brand" title="Agent Work Studio">
        <span className="brand-mark" aria-hidden="true">
          A
        </span>
        <span className="brand-name">Agent Work Studio</span>
      </div>

      <span className="topbar-divider" aria-hidden="true" />
      <span className="home-root-chip" title={state.workspaceRoot ?? ''} data-testid="home-root">
        <Braces size={13} strokeWidth={1.7} aria-hidden="true" />
        用户目录
      </span>

      <nav className="window-tabs" aria-label="已打开的窗口" data-testid="window-tabs">
        {state.windows.map((item) => {
          const active = item.id === state.activeWindowId
          const Icon = iconFor(item.kind)
          return (
            <div
              key={item.id}
              className={`window-tab ${active ? 'is-active' : ''}`}
              data-window-id={item.id}
              data-window-kind={item.kind}
              data-window-target={item.targetId}
            >
              <button
                type="button"
                className="window-tab-main"
                aria-label={`${item.title}窗口${active ? '，当前窗口' : ''}`}
                aria-current={active ? 'page' : undefined}
                data-testid={`window-tab-${item.kind}-${item.targetId}`}
                onClick={() => dispatch({ type: 'setActiveWindow', windowId: item.id })}
                title={item.title}
              >
                <Icon size={13} strokeWidth={1.8} aria-hidden="true" />
                <span className="window-tab-title">{item.title}</span>
              </button>
              {item.kind !== 'home' && (
                <button
                  type="button"
                  className="window-tab-close"
                  aria-label={`关闭窗口 ${item.title}`}
                  title="关闭窗口"
                  data-testid={`close-window-${item.kind}-${item.targetId}`}
                  onClick={() => dispatch({ type: 'closeWindow', windowId: item.id })}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          )
        })}
      </nav>

      <span className="topbar-spacer" />

      <button
        type="button"
        className="topbar-tool-button"
        onClick={openDshDialog}
        title="打开设置"
        aria-label="打开设置"
        data-testid="settings-button"
      >
        <Settings size={14} />
      </button>
      <button
        className={`topbar-chip dsh-status ${dshStateClass}`}
        onClick={openDshDialog}
        aria-label={`${dshLabel}，打开 DeepSeek Harness 连接设置`}
        title={dshConnection.message ?? dshLabel}
        data-testid="dsh-connection-button"
        data-dsh-phase={dshConnection.phase}
      >
        <Boxes size={14} strokeWidth={1.8} aria-hidden="true" />
        <span className="chip-label">{dshLabel}</span>
      </button>
    </header>
  )
}
