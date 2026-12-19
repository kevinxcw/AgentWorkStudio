import {
  FileCode2,
  FolderTree,
  GripVertical,
  MessageSquareText,
  PanelsTopLeft,
  SquareArrowOutUpRight,
  SquareTerminal,
  X,
  Maximize2,
  Minimize2,
  type LucideIcon,
} from 'lucide-react'
import type { AppKind, LocalAppKind } from '../../../shared/types'
import { baseName, isDocumentDirty } from '../state/workbench'
import { useWorkbench } from './WorkbenchContext'
import { FilesPane } from '../panes/FilesPane'
import { EditorPane } from '../panes/EditorPane'
import { TerminalPane } from '../panes/TerminalPane'
import { workbenchApi } from '../../api'
import { SessionWindow } from './SessionWindow'
import { NativePageWindow } from './NativePageWindow'

const KIND_ICON: Record<AppKind, LucideIcon> = {
  files: FolderTree,
  editor: FileCode2,
  terminal: SquareTerminal,
  session: MessageSquareText,
  'dsh-page': PanelsTopLeft,
}

const KIND_LABEL: Record<AppKind, string> = {
  files: '文件',
  editor: '编辑器',
  terminal: 'Ghostty 终端',
  session: 'DSH 会话',
  'dsh-page': 'DSH 页面',
}

const KIND_ORDER: LocalAppKind[] = ['files', 'editor', 'terminal']

export function PaneView({ paneId, pageId }: { paneId: string; pageId: string }) {
  const { state, dispatch, sessions, beginWindowDrag } = useWorkbench()
  const page = state.pages.find((candidate) => candidate.id === pageId)
  const pane = state.panes[paneId]
  const app = pane ? state.apps[pane.appId] : undefined
  if (!page || !pane || !app) return null

  const expanded = state.expandedPaneId === paneId
  const Icon = KIND_ICON[app.kind]
  const doc = app.kind === 'editor' && app.filePath ? state.documents[app.filePath] : undefined

  let title = KIND_LABEL[app.kind]
  if (app.kind === 'editor') title = app.filePath ? baseName(app.filePath) : '文本编辑器'
  if (app.kind === 'files') title = '文件目录'
  if (app.kind === 'session') {
    const summary = sessions?.byId?.[app.sessionId ?? '']
    title = summary?.displayTitle ?? summary?.title ?? app.title ?? 'DSH 会话'
  }
  if (app.kind === 'dsh-page') title = app.title ?? 'DSH 页面'

  const closePane = () => {
    if (doc && isDocumentDirty(doc)) {
      if (!window.confirm(`“${doc.name}”有未保存的修改，关闭窗口会丢弃它。确定关闭吗？`)) return
    }
    if (app.kind === 'terminal') void workbenchApi.ptyKill(paneId).catch(() => undefined)
    dispatch({ type: 'closePane', paneId })
  }

  const onAddPane = (value: string) => {
    if (!value) return
    const [direction, kind] = value.split(':') as ['row' | 'column', LocalAppKind]
    if (!KIND_ORDER.includes(kind)) return
    dispatch({ type: 'splitPane', targetPaneId: paneId, direction, kind })
  }

  return (
    <section
      className={`pane-slot ${expanded ? 'is-expanded' : ''}`}
      data-testid={`pane-${app.kind}`}
      data-pane-id={paneId}
      data-app-kind={app.kind}
      data-expanded={expanded ? 'true' : undefined}
      data-snap-pane-id={paneId}
      aria-label={`${title} 窗口`}
    >
      <header className="pane-header">
        <div
          className="pane-drag-handle"
          title="拖动这个窗口：移到其他工作区，或停靠到目标窗口的上、下、左、右半区"
          data-testid={`pane-drag-${paneId}`}
          onPointerDown={(event) => beginWindowDrag(paneId, event)}
        >
          <GripVertical className="pane-drag-grip" size={13} aria-hidden="true" />
          <Icon className={`pane-icon kind-${app.kind}`} size={14} strokeWidth={1.8} aria-hidden="true" />
          <span className="pane-title-text">{title}</span>
          {app.kind === 'editor' && doc && isDocumentDirty(doc) && (
            <span className="pane-dirty-dot" title="有未保存的修改" aria-label="有未保存的修改" />
          )}
        </div>

        <div className="pane-actions">
          <select
            className="pane-split-select"
            aria-label="拆分此窗口并添加应用"
            title="拆分此窗口并添加应用"
            value=""
            onChange={(event) => onAddPane(event.target.value)}
          >
            <option value="" disabled>
              ＋ 拆分
            </option>
            <optgroup label="向右拆分">
              {KIND_ORDER.map((kind) => (
                <option key={`row-${kind}`} value={`row:${kind}`}>
                  {KIND_LABEL[kind]}
                </option>
              ))}
            </optgroup>
            <optgroup label="向下拆分">
              {KIND_ORDER.map((kind) => (
                <option key={`column-${kind}`} value={`column:${kind}`}>
                  {KIND_LABEL[kind]}
                </option>
              ))}
            </optgroup>
          </select>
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
            aria-label={expanded ? '收起窗格' : '展开窗格'}
            title={expanded ? '收起窗格（Esc）' : '展开窗格'}
            data-testid={`expand-button-${paneId}`}
            onClick={() => dispatch({ type: 'toggleExpand', paneId })}
          >
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            className="icon-button pane-icon-button pane-close"
            type="button"
            aria-label="关闭窗口"
            title="关闭窗口"
            data-testid={`close-button-${paneId}`}
            onClick={closePane}
          >
            <X size={15} />
          </button>
        </div>
      </header>

      <div className="pane-body">
      {app.kind === 'files' && <FilesPane paneId={paneId} />}
      {app.kind === 'editor' && <EditorPane paneId={paneId} appId={app.id} />}
      {app.kind === 'terminal' && <TerminalPane appId={app.id} paneId={paneId} />}
      {app.kind === 'session' && <SessionWindow app={app} />}
      {app.kind === 'dsh-page' && <NativePageWindow app={app} />}
      </div>
    </section>
  )
}
