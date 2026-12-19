import { useRef, type PointerEvent as ReactPointerEvent, type KeyboardEvent } from 'react'
import { FileCode2, FolderTree, PanelsTopLeft, SquareTerminal } from 'lucide-react'
import type { LayoutNode } from '../../../shared/types'
import { clampRatio } from '../state/layout'
import { useWorkbench } from './WorkbenchContext'
import { PaneView } from './PaneView'

export function PageSurface({ pageId, active }: { pageId: string; active: boolean }) {
  const { state } = useWorkbench()
  const page = state.pages.find((candidate) => candidate.id === pageId)
  if (!page) return null
  return (
    <section
      className={`page-surface ${active ? 'is-active' : ''}`}
      data-testid={`page-${page.name}`}
      data-page-id={page.id}
      data-snap-workspace-id={page.id}
      aria-hidden={!active}
      inert={!active}
    >
      {page.layout ? (
        <LayoutNodeView node={page.layout} pageId={page.id} />
      ) : (
        <EmptyWorkspace pageId={page.id} />
      )}
    </section>
  )
}

/**
 * A freshly created workspace starts as a real empty canvas. A sidebar click
 * fills it with its first window; existing windows can also be dropped here.
 */
function EmptyWorkspace({ pageId }: { pageId: string }) {
  const { dispatch } = useWorkbench()
  return (
    <div className="workspace-empty" data-testid="workspace-empty">
      <div className="workspace-empty-icon" aria-hidden="true">
        <PanelsTopLeft size={27} strokeWidth={1.45} />
      </div>
      <h2>空白工作区</h2>
      <p>
        在左侧点击一个 Session 或插件，它会直接占满这个工作区；
        <br />
        也可以把其他工作区里的窗口拖到这里，或先添加一个本地窗口。
      </p>
      <div className="workspace-empty-actions">
        <button
          type="button"
          className="workspace-empty-action"
          data-testid="add-empty-files"
          onClick={() => dispatch({ type: 'addLocalWindow', pageId, kind: 'files' })}
        >
          <FolderTree size={14} aria-hidden="true" />
          文件目录
        </button>
        <button
          type="button"
          className="workspace-empty-action"
          data-testid="add-empty-editor"
          onClick={() => dispatch({ type: 'addLocalWindow', pageId, kind: 'editor' })}
        >
          <FileCode2 size={14} aria-hidden="true" />
          文本编辑器
        </button>
        <button
          type="button"
          className="workspace-empty-action"
          data-testid="add-empty-terminal"
          onClick={() => dispatch({ type: 'addLocalWindow', pageId, kind: 'terminal' })}
        >
          <SquareTerminal size={14} aria-hidden="true" />
          Ghostty 终端
        </button>
      </div>
    </div>
  )
}

function LayoutNodeView({ node, pageId }: { node: LayoutNode; pageId: string }) {
  if (node.type === 'pane') return <PaneView paneId={node.paneId} pageId={pageId} />
  return <SplitView node={node} pageId={pageId} />
}

function SplitView({
  node,
  pageId,
}: {
  node: Extract<LayoutNode, { type: 'split' }>
  pageId: string
}) {
  const { dispatch } = useWorkbench()
  const containerRef = useRef<HTMLDivElement>(null)
  const row = node.direction === 'row'

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const container = containerRef.current
    if (!container) return
    event.preventDefault()
    const rect = container.getBoundingClientRect()
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    document.body.classList.add('is-resizing-split')

    const move = (moveEvent: PointerEvent) => {
      if (row) {
        dispatch({
          type: 'setRatio',
          splitId: node.id,
          ratio: (moveEvent.clientX - rect.left) / Math.max(1, rect.width),
        })
      } else {
        dispatch({
          type: 'setRatio',
          splitId: node.id,
          ratio: (moveEvent.clientY - rect.top) / Math.max(1, rect.height),
        })
      }
    }
    const cleanup = () => {
      document.body.classList.remove('is-resizing-split')
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', cleanup)
      window.removeEventListener('pointercancel', cleanup)
      try {
        handle.releasePointerCapture(event.pointerId)
      } catch {
        // capture may already be released
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', cleanup)
    window.addEventListener('pointercancel', cleanup)
  }

  const nudge = (event: KeyboardEvent<HTMLDivElement>) => {
    const forward = row ? 'ArrowRight' : 'ArrowDown'
    const backward = row ? 'ArrowLeft' : 'ArrowUp'
    if (event.key !== forward && event.key !== backward) return
    event.preventDefault()
    const direction = event.key === forward ? 1 : -1
    dispatch({ type: 'setRatio', splitId: node.id, ratio: clampRatio(node.ratio + direction * 0.025) })
  }

  return (
    <div
      ref={containerRef}
      className="split-node"
      data-split-id={node.id}
      style={{ flexDirection: row ? 'row' : 'column' }}
    >
      <div className="split-child" style={{ flexGrow: node.ratio }}>
        <LayoutNodeView node={node.first} pageId={pageId} />
      </div>
      <div
        className={`split-handle ${row ? 'is-vertical' : 'is-horizontal'}`}
        role="separator"
        aria-label={row ? '调整左右窗格宽度' : '调整上下窗格高度'}
        aria-orientation={row ? 'vertical' : 'horizontal'}
        aria-valuemin={8}
        aria-valuemax={92}
        aria-valuenow={Math.round(node.ratio * 100)}
        tabIndex={0}
        onPointerDown={startDrag}
        onKeyDown={nudge}
        onDoubleClick={() => dispatch({ type: 'setRatio', splitId: node.id, ratio: 0.5 })}
      >
        <span className="split-handle-grip" aria-hidden="true" />
      </div>
      <div className="split-child" style={{ flexGrow: 1 - node.ratio }}>
        <LayoutNodeView node={node.second} pageId={pageId} />
      </div>
    </div>
  )
}
