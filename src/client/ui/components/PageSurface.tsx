import {
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type KeyboardEvent,
} from 'react'
import { PanelsTopLeft } from 'lucide-react'
import type { LayoutNode } from '../../../shared/types'
import { clampRatio } from '../state/layout'
import { useWorkbench } from './WorkbenchContext'
import { PaneView } from './PaneView'

export function PageSurface({ pageId, active }: { pageId: string; active: boolean }) {
  const { state, takeLayoutOrigin } = useWorkbench()
  const page = state.pages.find((candidate) => candidate.id === pageId)
  const surfaceRef = useRef<HTMLElement>(null)
  const previousRects = useRef(new Map<string, DOMRect>())
  const wasActive = useRef(false)

  useLayoutEffect(() => {
    const surface = surfaceRef.current
    if (!surface) return
    const current = new Map<string, DOMRect>()
    const elements = new Map<string, HTMLElement>()
    for (const element of surface.querySelectorAll<HTMLElement>('.pane-slot[data-snap-pane-id]')) {
      const paneId = element.dataset.snapPaneId
      if (!paneId) continue
      current.set(paneId, element.getBoundingClientRect())
      elements.set(paneId, element)
    }
    const becameActive = active && !wasActive.current
    wasActive.current = active
    const resizing = document.body.classList.contains('is-resizing-split')
    if (!active || becameActive || resizing || typeof Element.prototype.animate !== 'function') {
      previousRects.current = current
      return
    }
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    if (!reduceMotion) {
      for (const [paneId, element] of elements) {
        const next = current.get(paneId)
        if (!next || next.width < 1 || next.height < 1) continue
        const preview = takeLayoutOrigin(paneId)
        const previous = preview
          ? {
              left: preview.left,
              top: preview.top,
              width: preview.width,
              height: preview.height,
            }
          : previousRects.current.get(paneId)
        if (!previous) {
          const animation = element.animate(
            [
              { opacity: 0.3, transform: 'scale(0.985)' },
              { opacity: 1, transform: 'scale(1)' },
            ],
            { duration: 170, easing: 'cubic-bezier(0.2, 0.75, 0.25, 1)' },
          )
          animation.finished.catch(() => undefined)
          continue
        }
        if (previous.width < 1 || previous.height < 1) continue
        const moved =
          Math.abs(previous.left - next.left) > 0.5
          || Math.abs(previous.top - next.top) > 0.5
          || Math.abs(previous.width - next.width) > 0.5
          || Math.abs(previous.height - next.height) > 0.5
        if (!moved) continue
        const dx = previous.left - next.left
        const dy = previous.top - next.top
        const sx = previous.width / next.width
        const sy = previous.height / next.height
        const oldZ = element.style.zIndex
        element.style.zIndex = '32'
        const animation = element.animate(
          [
            {
              transformOrigin: 'top left',
              transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`,
            },
            { transformOrigin: 'top left', transform: 'translate(0px, 0px) scale(1, 1)' },
          ],
          { duration: 190, easing: 'cubic-bezier(0.2, 0.75, 0.25, 1)' },
        )
        animation.finished
          .catch(() => undefined)
          .finally(() => {
            element.style.zIndex = oldZ
          })
      }
    }
    previousRects.current = current
  }, [active, pageId, state.expandedPaneId, page?.layout, takeLayoutOrigin])

  if (!page) return null
  return (
    <section
      ref={surfaceRef}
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
        <EmptyWorkspace />
      )}
    </section>
  )
}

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
