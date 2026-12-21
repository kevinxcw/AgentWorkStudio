import {
  memo,
  useCallback,
  useMemo,
  useRef,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type KeyboardEvent,
} from 'react'
import { PanelsTopLeft } from 'lucide-react'
import type { LayoutNode } from '../../../shared/types'
import {
  clampRatio,
  collectPaneIds,
  firstPaneId,
  fullyCollapsedHeight,
  splitGridTracks,
} from '../state/layout'
import { useWorkbench, useWorkbenchState } from './WorkbenchContext'
import { BlankTail } from './BlankTail'
import type { PaneHostRegistry } from '../paneHosts'

export const PageSurface = memo(function PageSurface({
  pageId,
  active,
  hostRegistry,
}: {
  pageId: string
  active: boolean
  hostRegistry: PaneHostRegistry
}) {
  const page = useWorkbenchState((state) => state.pages.find((candidate) => candidate.id === pageId))
  const collapsedKey = useWorkbenchState((state) => {
    if (!page?.layout) return ''
    return collectPaneIds(page.layout)
      .filter((paneId) => state.collapsedPaneIds.includes(paneId))
      .join('\n')
  })
  const collapsed = useMemo(
    () => new Set(collapsedKey ? collapsedKey.split('\n') : []),
    [collapsedKey],
  )

  if (!page) return null
  return (
    <section
      className={`page-surface ${active ? 'is-active' : ''}`}
      data-testid={`page-${page.name}`}
      data-page-id={page.id}
      data-workspace-no={page.workspaceNo}
      data-snap-workspace-id={page.id}
      aria-hidden={!active}
      inert={!active}
    >
      {page.layout ? (
        <div className="page-layout-root">
          <LayoutNodeView
            node={page.layout}
            pageId={page.id}
            collapsed={collapsed}
            allowLeafTail
            hostRegistry={hostRegistry}
          />
        </div>
      ) : (
        <EmptyWorkspace />
      )}
    </section>
  )
})

/**
 * A freshly created workspace starts as a real empty canvas. A sidebar click
 * fills it with its first window; existing windows can also be dropped here.
 */
function EmptyWorkspace() {
  return (
    <div className="workspace-empty" data-testid="workspace-empty">
      <div className="workspace-empty-icon" aria-hidden="true">
        <PanelsTopLeft size={27} strokeWidth={1.45} />
      </div>
      <h2>空白工作区</h2>
      <p>
        使用上方「新建窗口」选择内容和初始设置，它会占满这个工作区；
        <br />
        也可以点击左侧的 Session/插件，或把其他工作区里的窗口拖到这里。
      </p>
    </div>
  )
}

function LayoutNodeView({
  node,
  pageId,
  collapsed,
  allowLeafTail,
  hostRegistry,
}: {
  node: LayoutNode
  pageId: string
  collapsed: ReadonlySet<string>
  allowLeafTail: boolean
  hostRegistry: PaneHostRegistry
}) {
  if (node.type === 'pane') {
    return <PaneAnchor paneId={node.paneId} hostRegistry={hostRegistry} />
  }
  return (
    <SplitView
      node={node}
      pageId={pageId}
      collapsed={collapsed}
      allowLeafTail={allowLeafTail}
      hostRegistry={hostRegistry}
    />
  )
}

/**
 * An empty layout leaf. The real window lives in a stable portal host and is
 * attached here by ref, so moving the leaf never remounts its contents.
 */
const PaneAnchor = memo(function PaneAnchor({
  paneId,
  hostRegistry,
}: {
  paneId: string
  hostRegistry: PaneHostRegistry
}) {
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const bindAnchor = useCallback(
    (node: HTMLDivElement | null) => {
      const previous = anchorRef.current
      if (previous && previous !== node) hostRegistry.detach(paneId, previous)
      anchorRef.current = node
      if (node) hostRegistry.attach(paneId, node)
    },
    [hostRegistry, paneId],
  )
  return (
    <div
      ref={bindAnchor}
      className="pane-anchor"
      data-pane-anchor={paneId}
    />
  )
})

function SplitView({
  node,
  pageId,
  collapsed,
  allowLeafTail,
  hostRegistry,
}: {
  node: Extract<LayoutNode, { type: 'split' }>
  pageId: string
  collapsed: ReadonlySet<string>
  allowLeafTail: boolean
  hostRegistry: PaneHostRegistry
}) {
  const { dispatch, openNewWindowDialog } = useWorkbench()
  const containerRef = useRef<HTMLDivElement>(null)
  const row = node.direction === 'row'
  const firstCollapsedHeight = fullyCollapsedHeight(node.first, collapsed)
  const secondCollapsedHeight = fullyCollapsedHeight(node.second, collapsed)
  const bothCollapsed = firstCollapsedHeight !== null && secondCollapsedHeight !== null
  const tracks = splitGridTracks(node, collapsed)
  const gridStyle: CSSProperties = {
    gridTemplateColumns: tracks.columns,
    gridTemplateRows: tracks.rows,
  }

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const container = containerRef.current
    if (!container) return
    event.preventDefault()
    const rect = container.getBoundingClientRect()
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    document.body.classList.add('is-resizing-split')
    let pendingRatio: number | null = null
    let frame = 0

    const flush = () => {
      if (frame) {
        cancelAnimationFrame(frame)
        frame = 0
      }
      if (pendingRatio === null) return
      const ratio = pendingRatio
      pendingRatio = null
      dispatch({ type: 'setRatio', splitId: node.id, ratio })
    }

    const move = (moveEvent: PointerEvent) => {
      pendingRatio = row
        ? (moveEvent.clientX - rect.left) / Math.max(1, rect.width)
        : (moveEvent.clientY - rect.top) / Math.max(1, rect.height)
      if (!frame) frame = requestAnimationFrame(flush)
    }
    const cleanup = () => {
      flush()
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
      data-split-direction={row ? 'row' : 'column'}
      style={gridStyle}
    >
      <div className="split-child">
        <LayoutNodeView
          node={node.first}
          pageId={pageId}
          collapsed={collapsed}
          allowLeafTail={row}
          hostRegistry={hostRegistry}
        />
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
      <div className="split-child">
        <LayoutNodeView
          node={node.second}
          pageId={pageId}
          collapsed={collapsed}
          allowLeafTail={row}
          hostRegistry={hostRegistry}
        />
      </div>
      {!row && bothCollapsed && allowLeafTail && (
        <BlankTail
          target={{ kind: 'split', id: node.id }}
          label="在已收起窗口下方的空白区域新建窗口"
          onOpen={() => openNewWindowDialog(firstPaneId(node), { kind: 'split', id: node.id })}
        />
      )}
    </div>
  )
}
