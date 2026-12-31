import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  Columns2,
  Ellipsis,
  GitMerge,
  MoveRight,
  Plus,
  SquareTerminal,
  X,
} from 'lucide-react'
import type { AppInstance, TerminalTab, WorkbenchState } from '../../../shared/types'
import {
  activeTerminalTabOf,
  isTerminalKind,
  terminalTabTitle,
  terminalTabsOf,
} from '../../../shared/terminalTabs'
import { useWorkbench, useWorkbenchState } from './WorkbenchContext'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { collectPaneIds } from '../state/layout'
import { automaticAppTitle, workspaceLabel } from '../state/windowPresentation'

const TAB_MIME = 'application/x-aws-terminal-tab'

interface ActiveTabDrag {
  fromPaneId: string
  tabId: string
  handled: boolean
  cancelled: boolean
}

/** One native drag at a time; drop targets mark it handled before dragend. */
let activeTabDrag: ActiveTabDrag | null = null
let removeDragCancelListener: (() => void) | null = null

interface TerminalWindowOption {
  paneId: string
  title: string
  workspace: string
  tabs: string[]
}

function terminalWindowOptions(
  state: WorkbenchState,
  excludePaneId: string,
): TerminalWindowOption[] {
  const options: TerminalWindowOption[] = []
  for (const page of state.pages) {
    for (const paneId of collectPaneIds(page.layout)) {
      if (paneId === excludePaneId) continue
      const pane = state.panes[paneId]
      const app = pane ? state.apps[pane.appId] : undefined
      if (!app || !isTerminalKind(app.kind)) continue
      const tabs = terminalTabsOf(app, paneId)
      const labels = tabLabels(tabs, state)
      options.push({
        paneId,
        title: automaticAppTitle(app),
        workspace: workspaceLabel(page),
        tabs: tabs.map((tab) => labels.get(tab.id) ?? terminalTabTitle(tab, state.terminalCwds[tab.id])),
      })
    }
  }
  return options
}

function dropIndex(bar: HTMLElement, clientX: number): number {
  const tabElements = [...bar.querySelectorAll<HTMLElement>('.terminal-tab[data-terminal-tab-id]')]
  let index = 0
  for (const element of tabElements) {
    const rect = element.getBoundingClientRect()
    if (clientX >= rect.left + rect.width / 2) index += 1
  }
  return index
}

/** Add a visible ordinal only when several pages share the same title. */
function tabLabels(tabs: readonly TerminalTab[], state: WorkbenchState): Map<string, string> {
  const base = tabs.map((tab) => terminalTabTitle(tab, state.terminalCwds[tab.id]))
  const totals = new Map<string, number>()
  const seen = new Map<string, number>()
  for (const label of base) totals.set(label, (totals.get(label) ?? 0) + 1)
  const labels = new Map<string, string>()
  tabs.forEach((tab, index) => {
    const title = base[index]
    if ((totals.get(title) ?? 0) <= 1) {
      labels.set(tab.id, title)
      return
    }
    const ordinal = (seen.get(title) ?? 0) + 1
    seen.set(title, ordinal)
    labels.set(tab.id, `${title} ${ordinal}`)
  })
  return labels
}

function parseTabDrag(event: DragEvent): { fromPaneId: string; tabId: string } | null {
  try {
    const raw = event.dataTransfer.getData(TAB_MIME)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (typeof parsed.fromPaneId !== 'string' || typeof parsed.tabId !== 'string') return null
    return { fromPaneId: parsed.fromPaneId, tabId: parsed.tabId }
  } catch {
    return null
  }
}

function TerminalWindowPicker({
  mode,
  paneId,
  tabId,
  tabLabel,
  onCancel,
}: {
  mode: 'move' | 'merge'
  paneId: string
  tabId?: string
  tabLabel?: string
  onCancel: () => void
}) {
  const { dispatch } = useWorkbench()
  const state = useWorkbenchState((snapshot) => snapshot)
  const options = useMemo(() => terminalWindowOptions(state, paneId), [state, paneId])
  const closeRef = useRef<HTMLButtonElement>(null)
  const titleId = `aws-terminal-window-${mode}-title`

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      onCancel()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onCancel])

  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  const choose = (option: TerminalWindowOption) => {
    if (mode === 'move' && tabId) {
      dispatch({
        type: 'moveTerminalTab',
        fromPaneId: paneId,
        tabId,
        toPaneId: option.paneId,
      })
    } else if (mode === 'merge') {
      dispatch({
        type: 'mergeTerminalWindow',
        sourcePaneId: option.paneId,
        targetPaneId: paneId,
      })
    }
    onCancel()
  }

  const dialog = (
    <div
      className="aws-dialog-layer terminal-window-dialog-layer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <section
        className="aws-dialog terminal-window-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="terminal-window-dialog"
        data-terminal-window-mode={mode}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="aws-dialog-header">
          <div>
            <h2 id={titleId}>
              {mode === 'move' ? `移动“${tabLabel ?? '标签页'}”` : '合并其他终端窗口'}
            </h2>
            <p>
              {mode === 'move'
                ? '选择目标终端窗口。标签页会原样移入，正在运行的终端进程不会重启。'
                : '所选窗口的全部标签页会按原顺序追加到当前窗口，终端进程不会重启。'}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="aws-dialog-close"
            aria-label="关闭终端窗口选择"
            title="取消"
            onClick={onCancel}
          >
            <X size={14} />
          </button>
        </header>
        <div className="terminal-window-options">
          {options.length === 0 ? (
            <p className="terminal-window-empty">没有其他终端窗口可供选择。</p>
          ) : (
            options.map((option) => (
              <button
                key={option.paneId}
                type="button"
                className="terminal-window-option"
                data-testid={`terminal-window-option-${option.paneId}`}
                onClick={() => choose(option)}
              >
                <span className="terminal-window-option-icon" aria-hidden="true">
                  <SquareTerminal size={16} />
                </span>
                <span className="terminal-window-option-copy">
                  <strong>{option.title}</strong>
                  <span>
                    {option.workspace} · {option.tabs.length} 个标签页
                    {option.tabs.length > 0 ? ` · ${option.tabs.join(' / ')}` : ''}
                  </span>
                </span>
                {mode === 'merge' ? <GitMerge size={14} aria-hidden="true" /> : <MoveRight size={14} aria-hidden="true" />}
              </button>
            ))
          )}
        </div>
        <footer className="aws-dialog-footer">
          <button type="button" className="aws-secondary-button" onClick={onCancel}>
            取消
          </button>
        </footer>
      </section>
    </div>
  )

  const host = typeof document !== 'undefined' ? document.querySelector('.aws-root') : null
  return host ? createPortal(dialog, host) : dialog
}

/**
 * Windows Terminal style page strip for one workbench terminal window.
 * Pages are front-end identities: switching, moving, splitting and merging
 * only rewrite the page's containing window and never end its process.
 */
export function TerminalTabBar({
  paneId,
  app,
}: {
  paneId: string
  app: AppInstance
}) {
  const { dispatch } = useWorkbench()
  const liveState = useWorkbenchState((snapshot) => snapshot)
  const tabs = terminalTabsOf(app, paneId)
  const active = activeTerminalTabOf(app, paneId)
  const labels = tabLabels(tabs, liveState)
  const otherWindows = useMemo(
    () => terminalWindowOptions(liveState, paneId),
    [liveState, paneId],
  )
  const [menu, setMenu] = useState<{ x: number; y: number; tabId: string } | null>(null)
  const [picker, setPicker] = useState<{
    mode: 'move' | 'merge'
    tabId?: string
    tabLabel?: string
  } | null>(null)
  const [dropTarget, setDropTarget] = useState(false)

  if (!active || tabs.length === 0) return null

  const menuTab = menu ? tabs.find((tab) => tab.id === menu.tabId) ?? active : active
  const menuItems = (): ContextMenuItem[] => {
    if (!menu) return []
    const isActive = menu.tabId === active.id
    const label = labels.get(menuTab.id)
      ?? terminalTabTitle(menuTab, liveState.terminalCwds[menuTab.id])
    return [
      {
        id: 'select',
        label: '切换到此标签页',
        disabled: isActive,
        onSelect: () => dispatch({ type: 'setActiveTerminalTab', paneId, tabId: menuTab.id }),
      },
      {
        id: 'split',
        label: '拆分到新窗口',
        icon: Columns2,
        disabled: tabs.length <= 1,
        onSelect: () => dispatch({ type: 'splitTerminalTab', paneId, tabId: menuTab.id }),
      },
      {
        id: 'move',
        label: '移动到其他终端窗口…',
        icon: MoveRight,
        disabled: otherWindows.length === 0,
        onSelect: () => setPicker({ mode: 'move', tabId: menuTab.id, tabLabel: label }),
      },
      {
        id: 'merge',
        label: '合并其他终端窗口到此窗口…',
        icon: GitMerge,
        disabled: otherWindows.length === 0,
        separatorBefore: true,
        onSelect: () => setPicker({ mode: 'merge' }),
      },
      {
        id: 'close',
        label: '关闭标签页',
        danger: true,
        separatorBefore: true,
        onSelect: () => dispatch({ type: 'closeTerminalTab', paneId, tabId: menuTab.id }),
      },
    ]
  }

  const onDragStart = (event: DragEvent<HTMLDivElement>, tabId: string) => {
    removeDragCancelListener?.()
    activeTabDrag = { fromPaneId: paneId, tabId, handled: false, cancelled: false }
    const onKeyDown = (keyboard: KeyboardEvent) => {
      if (keyboard.key !== 'Escape' || !activeTabDrag) return
      activeTabDrag.cancelled = true
      keyboard.preventDefault()
      keyboard.stopPropagation()
    }
    window.addEventListener('keydown', onKeyDown, true)
    removeDragCancelListener = () => window.removeEventListener('keydown', onKeyDown, true)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(TAB_MIME, JSON.stringify({ fromPaneId: paneId, tabId }))
  }

  const onDragEnd = (event: DragEvent<HTMLDivElement>, tabId: string) => {
    event.stopPropagation()
    removeDragCancelListener?.()
    removeDragCancelListener = null
    const drag = activeTabDrag
    activeTabDrag = null
    if (
      !drag
      || drag.fromPaneId !== paneId
      || drag.tabId !== tabId
      || drag.handled
      || drag.cancelled
    ) {
      return
    }
    // A tab dropped outside every terminal strip becomes its own terminal
    // window. A sole page is ignored by the reducer (nothing to split).
    dispatch({ type: 'splitTerminalTab', paneId, tabId })
  }

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (![...event.dataTransfer.types].includes(TAB_MIME)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    setDropTarget(true)
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    const payload = parseTabDrag(event)
    if (!payload) return
    event.preventDefault()
    event.stopPropagation()
    if (activeTabDrag) activeTabDrag.handled = true
    const index = dropIndex(event.currentTarget, event.clientX)
    dispatch({
      type: 'moveTerminalTab',
      fromPaneId: payload.fromPaneId,
      tabId: payload.tabId,
      toPaneId: paneId,
      toIndex: index,
    })
    setDropTarget(false)
  }

  const openMenuAt = (x: number, y: number, tabId: string) => {
    setMenu({ x, y, tabId })
  }

  return (
    <>
      <div
        className={`terminal-tabbar ${dropTarget ? 'is-drop-target' : ''}`}
        data-testid={`terminal-tabbar-${paneId}`}
        data-terminal-tabbar={paneId}
        onDragOver={onDragOver}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
          setDropTarget(false)
        }}
        onDrop={onDrop}
      >
        <div className="terminal-tab-strip" role="tablist" aria-label="终端标签页">
          {tabs.map((tab) => {
            const selected = tab.id === active.id
            const label = labels.get(tab.id) ?? terminalTabTitle(tab, liveState.terminalCwds[tab.id])
            const detail = tab.kind === 'dsh-terminal'
              ? `DSH 持久终端${tab.sessionId ? ` · ${tab.sessionId}` : ''}`
              : (liveState.terminalCwds[tab.id] ?? tab.directory ?? '终端')
            return (
              <div
                key={tab.id}
                className={`terminal-tab ${selected ? 'is-active' : ''}`}
                data-testid={`terminal-tab-${tab.id}`}
                data-terminal-tab-id={tab.id}
                data-terminal-tab-kind={tab.kind}
                draggable
                onDragStart={(event) => onDragStart(event, tab.id)}
                onDragEnd={(event) => onDragEnd(event, tab.id)}
                onContextMenu={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  openMenuAt(event.clientX, event.clientY, tab.id)
                }}
              >
                <button
                  type="button"
                  role="tab"
                  className="terminal-tab-main"
                  aria-selected={selected}
                  title={detail}
                  data-testid={`terminal-tab-select-${tab.id}`}
                  draggable
                  onClick={() => dispatch({ type: 'setActiveTerminalTab', paneId, tabId: tab.id })}
                >
                  <SquareTerminal size={12} aria-hidden="true" />
                  <span className="terminal-tab-label">{label}</span>
                </button>
                <button
                  type="button"
                  className="terminal-tab-close"
                  aria-label={`关闭标签页：${label}`}
                  title="关闭标签页"
                  data-testid={`terminal-tab-close-${tab.id}`}
                  onClick={(event) => {
                    event.stopPropagation()
                    dispatch({ type: 'closeTerminalTab', paneId, tabId: tab.id })
                  }}
                >
                  <X size={11} aria-hidden="true" />
                </button>
              </div>
            )
          })}
        </div>
        <div className="terminal-tabbar-actions">
          <button
            type="button"
            className="terminal-tabbar-button"
            aria-label={active.kind === 'dsh-terminal' ? '新建 DSH 终端标签页' : '新建终端标签页'}
            title={active.kind === 'dsh-terminal' ? '新建 DSH 终端标签页' : '新建终端标签页'}
            data-testid={`terminal-new-tab-${paneId}`}
            onClick={() => dispatch({ type: 'newTerminalTab', paneId })}
          >
            <Plus size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="terminal-tabbar-button"
            aria-label="标签页和窗口操作"
            title="标签页和窗口操作"
            aria-haspopup="menu"
            data-testid={`terminal-tab-actions-${paneId}`}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              openMenuAt(rect.left, rect.bottom + 4, active.id)
            }}
          >
            <Ellipsis size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label="终端标签页菜单"
          items={menuItems()}
          onClose={() => setMenu(null)}
        />
      )}
      {picker && (
        <TerminalWindowPicker
          mode={picker.mode}
          paneId={paneId}
          tabId={picker.tabId}
          tabLabel={picker.tabLabel}
          onCancel={() => setPicker(null)}
        />
      )}
    </>
  )
}
