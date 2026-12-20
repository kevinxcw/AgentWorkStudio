import { useEffect, useState, type ChangeEvent, type KeyboardEvent } from 'react'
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
import type { AppKind } from '../../../shared/types'
import { formatHomePath } from '../../../shared/paths'
import { isDocumentDirty, paneDirectory } from '../state/workbench'
import { automaticPaneTitle } from '../state/windowPresentation'
import { useWorkbench } from './WorkbenchContext'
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
export function PaneView({
  paneId,
  pageId,
  allowBlankTail = false,
}: {
  paneId: string
  pageId: string
  allowBlankTail?: boolean
}) {
  const {
    state,
    home,
    dispatch,
    sessions,
    beginWindowDrag,
    requestClosePane,
    openNewWindowDialog,
    beginRenameWindow,
    finishRenameWindow,
    renamingPaneId,
    closingPaneIds,
  } = useWorkbench()
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const page = state.pages.find((candidate) => candidate.id === pageId)
  const pane = state.panes[paneId]
  const app = pane ? state.apps[pane.appId] : undefined

  useEffect(() => {
    if (renamingPaneId !== paneId) return
    setRenameDraft(automaticPaneTitle(state, paneId, sessions))
    // Only reset the draft when this window actually enters rename mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paneId, renamingPaneId])

  if (!page || !pane || !app) return null

  const collapsed = state.collapsedPaneIds.includes(paneId)
  const expanded = !collapsed && state.expandedPaneId === paneId
  const focused = state.focusedPaneId === paneId
  const closing = closingPaneIds.has(paneId)
  const renaming = renamingPaneId === paneId
  const Icon = KIND_ICON[app.kind]
  const doc = app.kind === 'editor' && app.filePath ? state.documents[app.filePath] : undefined
  const title = automaticPaneTitle(state, paneId, sessions)
  const directory = paneDirectory(state, paneId, sessions)

  const commitRename = () => {
    finishRenameWindow(paneId, renameDraft)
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
      className={`pane-frame ${collapsed ? 'is-collapsed' : ''}`}
      data-pane-frame={paneId}
    >
      <section
      className={`pane-slot ${expanded ? 'is-expanded' : ''} ${collapsed ? 'is-collapsed' : ''} ${
        focused ? 'is-focused' : ''
      } ${closing ? 'is-closing' : ''}`}
      data-testid={`pane-${app.kind}`}
      data-pane-id={paneId}
      data-app-kind={app.kind}
      data-expanded={expanded ? 'true' : undefined}
      data-collapsed={collapsed ? 'true' : undefined}
      data-focused={focused ? 'true' : undefined}
      data-snap-pane-id={paneId}
      aria-label={`${title} 窗口${collapsed ? '，已收起' : ''}`}
      onPointerDownCapture={() => {
        if (!closing) dispatch({ type: 'focusPane', paneId })
      }}
    >
      <header className="pane-header">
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
            if (renaming || closing) return
            beginWindowDrag(paneId, event)
          }}
          onContextMenu={(event) => {
            if (renaming || closing) return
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
              <Icon
                className={`pane-icon kind-${app.kind}`}
                size={14}
                strokeWidth={1.8}
                aria-hidden="true"
              />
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
              {app.kind === 'editor' && doc && isDocumentDirty(doc) && (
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
            onClick={() => dispatch({ type: 'toggleCollapsed', paneId })}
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
              onClick={() => dispatch({ type: 'toggleExpand', paneId })}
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
        inert={collapsed || closing}
        aria-hidden={collapsed || closing || undefined}
      >
        {app.kind === 'files' && <FilesPane paneId={paneId} />}
        {app.kind === 'editor' && <EditorPane paneId={paneId} appId={app.id} />}
        {app.kind === 'image' && <ImagePane appId={app.id} paneId={paneId} />}
        {app.kind === 'document' && (
          <PaneErrorBoundary resetKey={app.filePath ?? app.id}>
            <DocumentPane appId={app.id} paneId={paneId} />
          </PaneErrorBoundary>
        )}
        {app.kind === 'terminal' && <TerminalPane appId={app.id} paneId={paneId} />}
        {app.kind === 'dsh-terminal' && <DshTerminalPane appId={app.id} paneId={paneId} />}
        {app.kind === 'browser' && <BrowserPane appId={app.id} paneId={paneId} />}
        {app.kind === 'session' && <SessionWindow app={app} />}
        {app.kind === 'dsh-page' && <NativePageWindow app={app} />}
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
                  onSelect: () => dispatch({ type: 'toggleExpand', paneId }),
                }]),
            {
              id: 'collapse',
              label: collapsed ? '展开窗口' : '收起窗口',
              onSelect: () => dispatch({ type: 'toggleCollapsed', paneId }),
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
}
