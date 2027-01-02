import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent,
} from 'react'
import {
  ChevronDown,
  ChevronUp,
  FileCode2,
  FolderTree,
  Globe2,
  GripVertical,
  Image as ImageIcon,
  FileText,
  Maximize2,
  MessageSquareText,
  Minimize2,
  PanelsTopLeft,
  SquareArrowOutUpRight,
  SquareTerminal,
  X,
  type LucideIcon,
} from 'lucide-react'
import type { AppKind, WorkbenchState } from '../../../shared/types'
import { activeTerminalTabOf } from '../../../shared/terminalTabs'
import { formatHomePath } from '../../../shared/paths'
import { appDirectory, isDocumentDirty } from '../state/workbench'
import { containsPane } from '../state/layout'
import { automaticAppTitle } from '../state/windowPresentation'
import { useWorkbench, useWorkbenchState, useWorkbenchUi } from './WorkbenchContext'
import { ContextMenu } from './ContextMenu'
import { FilesPane } from '../panes/FilesPane'
import { EditorPane } from '../panes/EditorPane'
import { ImagePane } from '../panes/ImagePane'
import { DocumentPane } from '../panes/DocumentPane'
import { TerminalPane } from '../panes/TerminalPane'
import { DshTerminalPane } from '../panes/DshTerminalPane'
import { BrowserPane } from '../panes/BrowserPane'
import { SessionWindow } from './SessionWindow'
import { NativePageWindow } from './NativePageWindow'
import { PaneErrorBoundary } from './PaneErrorBoundary'
import { BlankTail } from './BlankTail'
import { TerminalTabBar } from './TerminalTabBar'

const KIND_ICON: Record<AppKind, LucideIcon> = {
  files: FolderTree,
  editor: FileCode2,
  image: ImageIcon,
  document: FileText,
  terminal: SquareTerminal,
  'dsh-terminal': SquareTerminal,
  browser: Globe2,
  session: MessageSquareText,
  'dsh-page': PanelsTopLeft,
}
const NO_STORE_HOOK = (_selector: (value: any) => any): any => undefined

export const PaneView = memo(function PaneView({
  paneId,
  pageId,
  allowBlankTail = false,
  dormant = false,
  previewState,
}: {
  paneId: string
  pageId: string
  allowBlankTail?: boolean
  /** A non-active workspace hibernated by the idle policy; chrome stays light. */
  dormant?: boolean
  /** Temporary drag-preview layout; undefined keeps the committed controller state. */
  previewState?: WorkbenchState
}) {
  const {
    home,
    dispatch,
    useSessions,
    beginWindowDrag,
    requestClosePane,
    openNewWindowDialog,
    beginRenameWindow,
    finishRenameWindow,
  } = useWorkbench()
  const { renamingPaneId } = useWorkbenchUi()
  const frameRef = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLElement>(null)
  const headerMotionOriginRef = useRef<DOMRect | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const livePage = useWorkbenchState((state) => state.pages.find((candidate) => candidate.id === pageId))
  const livePane = useWorkbenchState((state) => state.panes[paneId])
  const liveApp = useWorkbenchState((state) => {
    const candidate = state.panes[paneId]
    return candidate ? state.apps[candidate.appId] : undefined
  })
  const liveCollapsed = useWorkbenchState((state) => state.collapsedPaneIds.includes(paneId))
  const liveExpanded = useWorkbenchState((state) => !liveCollapsed && state.expandedPaneId === paneId)
  const liveHiddenByExpanded = useWorkbenchState((state) =>
    state.expandedPaneId !== null
    && state.expandedPaneId !== paneId
    && livePage?.layout !== null
    && livePage?.layout !== undefined
    && containsPane(livePage.layout, state.expandedPaneId),
  )
  const liveFocused = useWorkbenchState((state) => state.focusedPaneId === paneId)
  const page = previewState
    ? previewState.pages.find((candidate) => candidate.id === pageId)
    : livePage
  const pane = previewState ? previewState.panes[paneId] : livePane
  const app = previewState
    ? (pane ? previewState.apps[pane.appId] : undefined)
    : liveApp
  const collapsed = previewState ? previewState.collapsedPaneIds.includes(paneId) : liveCollapsed
  const expanded = previewState
    ? !collapsed && previewState.expandedPaneId === paneId
    : liveExpanded
  const hiddenByExpanded = previewState
    ? previewState.expandedPaneId !== null
      && previewState.expandedPaneId !== paneId
      && page?.layout !== null
      && page?.layout !== undefined
      && containsPane(page.layout, previewState.expandedPaneId)
    : liveHiddenByExpanded
  const focused = previewState
    ? previewState.focusedPaneId === paneId
    : liveFocused
  const dirty = useWorkbenchState((state) => {
    if (app?.kind !== 'editor' || !app.filePath) return false
    const document = state.documents[app.filePath]
    return document ? isDocumentDirty(document) : false
  })
  const workspaceRoot = useWorkbenchState((state) => state.workspaceRoot)
  const terminalCwd = useWorkbenchState((state) => {
    const currentPane = state.panes[paneId]
    const currentApp = currentPane ? state.apps[currentPane.appId] : undefined
    const activeTab = activeTerminalTabOf(currentApp, paneId)
    return activeTab ? state.terminalCwds[activeTab.id] : undefined
  })
  const sessionId = app?.kind === 'session' || app?.kind === 'dsh-terminal'
    ? app.sessionId
    : undefined
  const readSessions = useSessions ?? NO_STORE_HOOK
  const liveSession = readSessions((snapshot: any) => {
    if (!sessionId) return ''
    const summary = snapshot?.byId?.[sessionId]
    const live = summary?.displayTitle ?? summary?.title
    const cwd = snapshot?.byId?.[sessionId]?.cwd
    return `${typeof live === 'string' ? live.trim() : ''}\u0000${
      typeof cwd === 'string' && cwd.startsWith('/') ? cwd : ''
    }`
  })
  const sessionDivider = liveSession.indexOf('\u0000')
  const liveSessionTitle = liveSession.slice(0, sessionDivider)
  const liveSessionCwd = liveSession.slice(sessionDivider + 1)
  const liveSessions = sessionId
    ? {
        byId: {
          [sessionId]: {
            displayTitle: liveSessionTitle,
            cwd: liveSessionCwd,
          },
        },
      }
    : undefined
  const title = automaticAppTitle(app, liveSessions)

  const rememberHeaderOrigin = () => {
    headerMotionOriginRef.current = headerRef.current?.getBoundingClientRect() ?? null
  }

  // FLIP only the 34px title bar for in-place rolling/unrolling. Fullscreen
  // enter/exit moves the whole stable host through PaneHostRegistry, so it
  // must not replay a second, header-only slide on top of that motion.
  useLayoutEffect(() => {
    const origin = headerMotionOriginRef.current
    headerMotionOriginRef.current = null
    if (!origin) return
    const header = headerRef.current
    if (!header) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const next = header.getBoundingClientRect()
    const dx = origin.left - next.left
    const dy = origin.top - next.top
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return
    const animation = header.animate(
      [
        { transform: `translate(${dx}px, ${dy}px)` },
        { transform: 'translate(0px, 0px)' },
      ],
      { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    )
    animation.finished.catch(() => undefined)
  }, [collapsed])

  useEffect(() => {
    if (renamingPaneId !== paneId || !app) return
    setRenameDraft(automaticAppTitle(app, liveSessions))
    // Only reset the draft when this window actually enters rename mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paneId, renamingPaneId])

  if (!page || !pane || !app) return null

  const renaming = renamingPaneId === paneId
  const Icon = KIND_ICON[app.kind]
  const directory = appDirectory(app, terminalCwd, workspaceRoot, liveSessions)
  const slotStyle: CSSProperties | undefined = collapsed
    ? {
        flex: '0 0 36px',
        height: 36,
        minHeight: 36,
        borderColor: 'color-mix(in srgb, var(--aws-border) 72%, var(--aws-border-soft))',
        boxShadow: '0 6px 16px -12px color-mix(in srgb, var(--aws-text) 35%, transparent)',
      }
    : undefined
  const frameStyle: CSSProperties | undefined = expanded
    ? { position: 'absolute', inset: 0, zIndex: 30, width: 'auto', height: 'auto' }
    : undefined
  const contentParked = collapsed || dormant
  const activeTerminalTab = app.kind === 'terminal' || app.kind === 'dsh-terminal'
    ? activeTerminalTabOf(app, paneId)
    : undefined
  const bodyStyle: CSSProperties | undefined =
    contentParked || hiddenByExpanded
      ? {
          contentVisibility: 'hidden',
          pointerEvents: collapsed || dormant ? 'none' : undefined,
        }
      : { animation: 'aws-pane-reveal 220ms cubic-bezier(0.22, 1, 0.36, 1)' }

  const commitRename = () => {
    finishRenameWindow(paneId, renameDraft)
  }

  const changeCollapsed = (next: boolean) => {
    rememberHeaderOrigin()
    if (next) {
      const frame = frameRef.current
      const active = document.activeElement
      if (
        frame
        && active instanceof HTMLElement
        && frame.querySelector('.pane-body')?.contains(active)
      ) {
        frame.querySelector<HTMLButtonElement>('[data-testid^="collapse-button-"]')?.focus({
          preventScroll: true,
        })
      }
    }
    dispatch({ type: 'toggleCollapsed', paneId })
  }

  const onRenameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      commitRename()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      finishRenameWindow(paneId, null)
    }
  }

  return (
    <div
      ref={frameRef}
      className="pane-frame"
      style={frameStyle}
      data-pane-frame={paneId}
    >
      {focused && (
        <span
          className="pane-focus-ring"
          style={collapsed ? { inset: '0 0 auto 0', height: 36 } : undefined}
          aria-hidden="true"
        />
      )}
      <section
      className="pane-slot"
      style={slotStyle}
      data-testid={`pane-${app.kind}`}
      data-pane-id={paneId}
      data-app-kind={app.kind}
      data-expanded={expanded ? 'true' : undefined}
      data-covered-by-expanded={hiddenByExpanded ? 'true' : undefined}
      data-collapsed={collapsed ? 'true' : undefined}
      data-focused={focused ? 'true' : undefined}
      data-content-parked={collapsed ? 'collapsed' : dormant ? 'idle' : undefined}
      data-snap-pane-id={paneId}
      aria-label={`${title} 窗口${collapsed ? '，已收起' : ''}`}
      onPointerDownCapture={() => {
        dispatch({ type: 'focusPane', paneId })
      }}
    >
      <header
        ref={headerRef}
        className="pane-header"
        style={collapsed ? { borderBottomColor: 'transparent' } : undefined}
      >
        <div
          className={`pane-drag-handle ${renaming ? 'is-renaming' : ''}`}
          title={
            renaming
              ? undefined
              : collapsed
                ? '单击展开窗口；拖动可移动或四向贴靠；右键打开窗口菜单'
                : '单击全屏/退出全屏；拖动可移动或四向贴靠；右键打开窗口菜单'
          }
          data-testid={`pane-drag-${paneId}`}
          onPointerDown={(event) => {
            if (renaming) return
            rememberHeaderOrigin()
            beginWindowDrag(paneId, event)
          }}
          onContextMenu={(event) => {
            if (renaming) return
            event.preventDefault()
            event.stopPropagation()
            setMenu({ x: event.clientX, y: event.clientY })
          }}
        >
          {renaming ? (
            <input
              className="pane-title-input"
              value={renameDraft}
              autoFocus
              aria-label={`重命名窗口：${title}`}
              placeholder="留空恢复自动标题"
              spellCheck={false}
              onChange={(event: ChangeEvent<HTMLInputElement>) => setRenameDraft(event.target.value)}
              onKeyDown={onRenameKeyDown}
              onBlur={commitRename}
              onClick={(event) => event.stopPropagation()}
            />
          ) : (
            <>
              <GripVertical className="pane-drag-grip" size={13} aria-hidden="true" />
              <span className={`pane-icon-badge kind-${app.kind}`} aria-hidden="true">
                <Icon
                  className={`pane-icon kind-${app.kind}`}
                  size={13}
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </span>
              <span className="pane-title-group">
                <span className="pane-title-text">{title}</span>
                {directory && (
                  <span
                    className="pane-directory"
                    title={directory}
                    data-testid={`pane-directory-${paneId}`}
                  >
                    {formatHomePath(directory, home)}
                  </span>
                )}
              </span>
              {dirty && (
                <span className="pane-dirty-dot" title="有未保存的修改" aria-label="有未保存的修改" />
              )}
            </>
          )}
        </div>

        <div className="pane-actions">
          <button
            className="icon-button pane-icon-button"
            type="button"
            aria-label={`在新工作区打开：${title}`}
            title="移到新工作区"
            data-testid={`pane-new-workspace-${paneId}`}
            onClick={() => dispatch({ type: 'movePaneToNewWorkspace', paneId, name: title })}
          >
            <SquareArrowOutUpRight size={13} />
          </button>
          <button
            className="icon-button pane-icon-button"
            type="button"
            aria-label={collapsed ? `展开窗口：${title}` : `收起窗口：${title}`}
            title={collapsed ? '展开窗口' : '收起窗口（只保留标题栏）'}
            aria-expanded={!collapsed}
            data-testid={`collapse-button-${paneId}`}
            onClick={() => changeCollapsed(!collapsed)}
          >
            {collapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
          </button>
          {!collapsed && (
            <button
              className="icon-button pane-icon-button"
              type="button"
              aria-label={expanded ? '退出全屏' : '全屏显示窗口'}
              title={expanded ? '退出全屏（Esc）' : '全屏显示窗口'}
              data-testid={`expand-button-${paneId}`}
              onClick={() => {
                dispatch({ type: 'toggleExpand', paneId })
              }}
            >
              {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          )}
          <button
            className="icon-button pane-icon-button pane-close"
            type="button"
            aria-label="关闭窗口"
            title="关闭窗口"
            data-testid={`close-button-${paneId}`}
            onClick={() => requestClosePane(paneId)}
          >
            <X size={15} />
          </button>
        </div>
      </header>

      <div
        className="pane-body"
        style={bodyStyle}
        inert={collapsed}
        aria-hidden={collapsed || undefined}
        data-testid={`pane-body-${paneId}`}
        data-pane-content-parked={contentParked ? 'true' : undefined}
      >
        {!contentParked && (
          <>
            {app.kind === 'files' && <FilesPane paneId={paneId} />}
            {app.kind === 'editor' && <EditorPane paneId={paneId} appId={app.id} />}
            {app.kind === 'image' && <ImagePane appId={app.id} paneId={paneId} />}
            {app.kind === 'document' && (
              <PaneErrorBoundary resetKey={app.filePath ?? app.id}>
                <DocumentPane appId={app.id} paneId={paneId} />
              </PaneErrorBoundary>
            )}
            {app.kind === 'browser' && <BrowserPane appId={app.id} paneId={paneId} pageId={pageId} />}
            {app.kind === 'session' && <SessionWindow app={app} paneId={paneId} />}
            {app.kind === 'dsh-page' && <NativePageWindow app={app} />}
            {(app.kind === 'terminal' || app.kind === 'dsh-terminal') && activeTerminalTab && (
              <div className="terminal-window-shell" data-terminal-window={paneId}>
                <TerminalTabBar paneId={paneId} app={app} />
                <div className="terminal-window-content">
                  {activeTerminalTab.kind === 'terminal' && (
                    <TerminalPane
                      key={activeTerminalTab.id}
                      tab={activeTerminalTab}
                      pageId={pageId}
                      paneId={paneId}
                    />
                  )}
                  {activeTerminalTab.kind === 'dsh-terminal' && (
                    <DshTerminalPane
                      key={activeTerminalTab.id}
                      tab={activeTerminalTab}
                      paneId={paneId}
                    />
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={`${title} 窗口菜单`}
          onClose={() => setMenu(null)}
          items={[
            {
              id: 'new',
              label: '新建窗口…',
              onSelect: () => openNewWindowDialog(paneId),
            },
            {
              id: 'rename',
              label: '重命名窗口',
              separatorBefore: true,
              onSelect: () => beginRenameWindow(paneId),
            },
            ...(collapsed
              ? []
              : [{
                  id: 'expand',
                  label: expanded ? '退出全屏' : '全屏显示窗口',
                  onSelect: () => {
                    dispatch({ type: 'toggleExpand', paneId })
                  },
                }]),
            {
              id: 'collapse',
              label: collapsed ? '展开窗口' : '收起窗口',
              onSelect: () => changeCollapsed(!collapsed),
            },
            {
              id: 'new-workspace',
              label: '移到新工作区',
              onSelect: () => dispatch({ type: 'movePaneToNewWorkspace', paneId, name: title }),
            },
            {
              id: 'close',
              label: '关闭窗口',
              danger: true,
              separatorBefore: true,
              onSelect: () => requestClosePane(paneId),
            },
          ]}
        />
      )}
      </section>
      {collapsed && allowBlankTail && (
        <BlankTail
          target={{ kind: 'pane', id: paneId }}
          label={`在“${title}”下方的空白区域新建窗口`}
          onOpen={() => openNewWindowDialog(paneId, { kind: 'pane', id: paneId })}
        />
      )}
    </div>
  )
})
