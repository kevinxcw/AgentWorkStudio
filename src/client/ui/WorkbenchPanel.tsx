import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  GripVertical,
  LoaderCircle,
  LogOut,
  PanelsTopLeft,
  Pencil,
  Plus,
  RefreshCw,
  SquarePlus,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react'
import type { BlankTailTarget, SnapZone, WorkPage, WorkbenchState } from '../../shared/types'
import { SESSION_SLOT } from '../constants'
import type { WorkbenchController } from '../workbenchController'
import { workbenchApi } from '../api'
import {
  collectPaneIds,
  largestPaneId,
  paneLeafTailPermissions,
  snapPreviewRect,
  snapZoneAtPoint,
  type ViewportRect,
} from './state/layout'
import { isDocumentDirty, paneDirectory } from './state/workbench'
import { automaticPaneTitle } from './state/windowPresentation'
import {
  WorkbenchContext,
  WorkbenchUiContext,
  type WorkbenchContextValue,
  type WorkbenchUiContextValue,
} from './components/WorkbenchContext'
import { PageSurface } from './components/PageSurface'
import { PaneView } from './components/PaneView'
import { ContextMenu } from './components/ContextMenu'
import { NewWindowDialog } from './components/NewWindowDialog'
import { PaneHostRegistry } from './paneHosts'
import {
  WorkspaceSessionStatusIndicator,
  workspaceSessionStatusLabelId,
} from './components/WorkspaceSessionStatus'

export interface WorkbenchPanelProps {
  controller: WorkbenchController
  /** The exact standard/props face DSH gave this `main` slot occupant. */
  dsh: any
}

interface DropTarget {
  pageId: string
  /** Null only for a whole-workspace drop into an empty workspace. */
  paneId: string | null
  zone: SnapZone
  blankTail?: BlankTailTarget
  preview: ViewportRect
}

interface WorkspaceDragState {
  paneId: string
  x: number
  y: number
  drop: DropTarget | null
  pendingPageId: string | null
}

interface DropProbe {
  drop: DropTarget | null
  pendingPageId: string | null
}

function noDrop(): DropProbe {
  return { drop: null, pendingPageId: null }
}

const SNAP_LABEL: Record<SnapZone, string> = {
  left: '放入左半区',
  right: '放入右半区',
  top: '放入上半区',
  bottom: '放入下半区',
  fill: '放入空白工作区',
}

function workspaceLabel(page: WorkPage): string {
  return page.name.trim() || '未命名工作区'
}

/**
 * Resolve what is under the pointer during a tiling drag. Workspace tabs are
 * not drop targets: dwelling on one activates that workspace so the following
 * pointer move can hit one of its real windows. A leaf is hit by its complete
 * rectangle; its center splits the area into four directional zones.
 */
function probeDropTarget(
  state: WorkbenchState,
  clientX: number,
  clientY: number,
  draggedPaneId: string,
): DropProbe {
  const element = document.elementFromPoint(clientX, clientY)
  if (!element) return noDrop()

  const tab = element.closest<HTMLElement>('[data-workspace-tab-id]')
  if (tab) {
    const pageId = tab.dataset.workspaceTabId
    return pageId && pageId !== state.activePageId ? { drop: null, pendingPageId: pageId } : noDrop()
  }

  const pageElement = element.closest<HTMLElement>('[data-snap-workspace-id]')
  const pageId = pageElement?.dataset.snapWorkspaceId
  const page = pageId ? state.pages.find((candidate) => candidate.id === pageId) : undefined
  if (!pageElement || !page) return noDrop()
  if (page.id !== state.activePageId) return noDrop()

  const tailElement = element.closest<HTMLElement>('[data-blank-tail-id]')
  if (tailElement && pageElement.contains(tailElement)) {
    const kind = tailElement.dataset.blankTailKind
    const id = tailElement.dataset.blankTailId
    const rect = tailElement.getBoundingClientRect()
    if ((kind === 'pane' || kind === 'split') && id && rect.height > 4) {
      return {
        drop: {
          pageId: page.id,
          paneId: null,
          zone: 'fill',
          blankTail: { kind, id },
          preview: {
            left: rect.left,
            top: rect.top,
            width: Math.max(0, rect.width),
            height: Math.max(0, rect.height),
          },
        },
        pendingPageId: null,
      }
    }
  }

  const paneElement = element.closest<HTMLElement>('[data-snap-pane-id]')
  if (paneElement && pageElement.contains(paneElement)) {
    const targetPaneId = paneElement.dataset.snapPaneId
    if (!targetPaneId || targetPaneId === draggedPaneId) return noDrop()
    const rect = paneElement.getBoundingClientRect()
    const zone = snapZoneAtPoint(clientX, clientY, rect)
    return {
      drop: {
        pageId: page.id,
        paneId: targetPaneId,
        zone,
        preview: snapPreviewRect(rect, zone),
      },
      pendingPageId: null,
    }
  }

  if (page.layout === null) {
    const rect = pageElement.getBoundingClientRect()
    const inset = 8
    return {
      drop: {
        pageId: page.id,
        paneId: null,
        zone: 'fill',
        preview: {
          left: rect.left + inset,
          top: rect.top + inset,
          width: Math.max(0, rect.width - inset * 2),
          height: Math.max(0, rect.height - inset * 2),
        },
      },
      pendingPageId: null,
    }
  }
  return noDrop()
}

/** The visible roomy blank tail under a collapsed pane, when it has one. */
function visibleBlankTailForPane(root: HTMLElement, paneId: string): BlankTailTarget | null {
  const paneElement = [...root.querySelectorAll<HTMLElement>('.pane-layer .pane-slot[data-pane-id]')]
    .find((candidate) => candidate.dataset.paneId === paneId)
  if (!paneElement || paneElement.dataset.collapsed !== 'true') return null
  const paneRect = paneElement.getBoundingClientRect()
  for (const element of root.querySelectorAll<HTMLElement>(
    '.pane-layer [data-blank-tail-id]',
  )) {
    const kind = element.dataset.blankTailKind
    const id = element.dataset.blankTailId
    if ((kind !== 'pane' && kind !== 'split') || !id) continue
    const rect = element.getBoundingClientRect()
    if (rect.height < 48) continue
    if (rect.top < paneRect.bottom - 1) continue
    if (rect.left > paneRect.left + 1 || rect.right < paneRect.right - 1) continue
    return { kind, id }
  }
  return null
}

function terminalPaneIdsInPage(state: WorkbenchState, pageId: string): string[] {
  const page = state.pages.find((candidate) => candidate.id === pageId)
  if (!page) return []
  return collectPaneIds(page.layout).filter((paneId) => {
    const app = state.panes[paneId] ? state.apps[state.panes[paneId].appId] : undefined
    return app?.kind === 'terminal'
  })
}

function dirtyDocumentNamesInPage(state: WorkbenchState, pageId: string): string[] {
  const page = state.pages.find((candidate) => candidate.id === pageId)
  if (!page) return []
  const names = new Set<string>()
  for (const paneId of collectPaneIds(page.layout)) {
    const app = state.panes[paneId] ? state.apps[state.panes[paneId].appId] : undefined
    if (app?.kind !== 'editor' || !app.filePath) continue
    const document = state.documents[app.filePath]
    if (document && isDocumentDirty(document)) names.add(document.name)
  }
  return [...names]
}

export function WorkbenchPanel({ controller, dsh }: WorkbenchPanelProps) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const rootRef = useRef<HTMLDivElement>(null)
  const [paneHosts] = useState(() => new PaneHostRegistry())
  const bindPaneLayer = useCallback(
    (node: HTMLDivElement | null) => paneHosts.setLayer(node),
    [paneHosts],
  )
  const [drag, setDrag] = useState<WorkspaceDragState | null>(null)
  const [newWindow, setNewWindow] = useState<{
    pageId: string
    anchorPaneId: string | null
    defaultDirectory: string
    blankTail: BlankTailTarget | null
  } | null>(null)
  const [pageMenu, setPageMenu] = useState<{ pageId: string; x: number; y: number } | null>(null)
  const [renamingPageId, setRenamingPageId] = useState<string | null>(null)
  const [pageRenameDraft, setPageRenameDraft] = useState('')
  const pageRenameCancelRef = useRef(false)
  const [renamingPaneId, setRenamingPaneId] = useState<string | null>(null)
  const renderSlot = dsh?.renderSlot
  const SessionProvider = dsh?.SessionProvider
  const useSessions = typeof dsh?.useSessions === 'function' ? dsh.useSessions : undefined
  const useSessionStatus = typeof dsh?.useSessionStatus === 'function' ? dsh.useSessionStatus : undefined
  const useWorkspaces = typeof dsh?.useWorkspaces === 'function' ? dsh.useWorkspaces : undefined
  const useTheme = typeof dsh?.useTheme === 'function' ? dsh.useTheme : undefined
  const state = snapshot.state
  const home = snapshot.home ?? '/'
  const paneIds = useMemo(() => {
    const ids = new Set<string>()
    for (const page of state?.pages ?? []) {
      for (const paneId of collectPaneIds(page.layout)) ids.add(paneId)
    }
    return ids
  }, [state?.pages])
  const renderedPanes = useMemo(
    () => (state?.pages ?? []).flatMap((page) => {
      const tailPermissions = paneLeafTailPermissions(page.layout)
      return collectPaneIds(page.layout).map((paneId) => ({
        paneId,
        pageId: page.id,
        allowBlankTail: tailPermissions.get(paneId) ?? false,
      }))
    }),
    [state?.pages],
  )

  useEffect(() => {
    paneHosts.retain(paneIds)
  }, [paneHosts, paneIds])

  useLayoutEffect(() => {
    paneHosts.updateLayout(
      renderedPanes,
      state?.activePageId ?? null,
      state?.expandedPaneId ?? null,
    )
  }, [paneHosts, renderedPanes, state?.activePageId, state?.expandedPaneId])

  useEffect(
    () => () => {
      document.body.classList.remove('is-moving-window')
    },
    [],
  )

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const live = controller.getSnapshot().state
      if (!live?.expandedPaneId) return
      const target = event.target
      if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]')) {
        return
      }
      if (document.querySelector('.aws-menu-layer, .aws-dialog-layer')) return
      controller.dispatch({ type: 'collapseExpanded' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [controller])

  const beginWindowDrag = useCallback(
    (paneId: string, event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || event.isPrimary === false) return
      event.preventDefault()
      const pointerId = event.pointerId
      const startX = event.clientX
      const startY = event.clientY
      let lastX = startX
      let lastY = startY
      let started = false
      let stopped = false
      let dragState: WorkspaceDragState | null = null
      let hoverTimer: number | undefined
      let pendingPageId: string | null = null
      let publishFrame = 0

      const clearHoverTimer = () => {
        if (hoverTimer !== undefined) {
          window.clearTimeout(hoverTimer)
          hoverTimer = undefined
        }
      }

      const cancelPublishFrame = () => {
        if (!publishFrame) return
        cancelAnimationFrame(publishFrame)
        publishFrame = 0
      }

      const cleanup = () => {
        if (stopped) return
        stopped = true
        clearHoverTimer()
        cancelPublishFrame()
        pendingPageId = null
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', cancel)
        window.removeEventListener('keydown', keyDown, true)
        window.removeEventListener('blur', cancelFromBlur)
        document.body.classList.remove('is-moving-window')
        setDrag(null)
      }

      const publishAt = (clientX: number, clientY: number) => {
        if (stopped || !dragState) return
        const liveState = controller.getSnapshot().state
        if (!liveState) return cleanup()
        const result = probeDropTarget(liveState, clientX, clientY, paneId)
        dragState = {
          ...dragState,
          x: clientX,
          y: clientY,
          drop: result.drop,
          pendingPageId: result.pendingPageId,
        }

        if (result.pendingPageId) {
          if (pendingPageId !== result.pendingPageId) {
            clearHoverTimer()
            const targetPageId = result.pendingPageId
            pendingPageId = targetPageId
            hoverTimer = window.setTimeout(() => {
              hoverTimer = undefined
              if (stopped || pendingPageId !== targetPageId) return
              pendingPageId = null
              const latest = controller.getSnapshot().state
              if (latest && latest.activePageId !== targetPageId) {
                controller.dispatch({ type: 'setActivePage', pageId: targetPageId })
              }
              if (dragState) dragState = { ...dragState, drop: null, pendingPageId: null }
              if (dragState) setDrag({ ...dragState })
              window.requestAnimationFrame(() => {
                if (!stopped) publishAt(lastX, lastY)
              })
            }, 340)
          }
        } else {
          clearHoverTimer()
          pendingPageId = null
        }
        if (dragState) setDrag({ ...dragState })
      }

      const schedulePublish = () => {
        if (stopped || publishFrame) return
        publishFrame = requestAnimationFrame(() => {
          publishFrame = 0
          if (!stopped) publishAt(lastX, lastY)
        })
      }

      const move = (moveEvent: PointerEvent) => {
        if (stopped || moveEvent.pointerId !== pointerId) return
        lastX = moveEvent.clientX
        lastY = moveEvent.clientY
        if (!started) {
          if (Math.hypot(lastX - startX, lastY - startY) < 5) return
          started = true
          document.body.classList.add('is-moving-window')
          dragState = { paneId, x: lastX, y: lastY, drop: null, pendingPageId: null }
        }
        moveEvent.preventDefault()
        schedulePublish()
      }

      const up = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== pointerId) return
        if (started && publishFrame) {
          cancelPublishFrame()
          publishAt(lastX, lastY)
        }
        const target = dragState?.drop ?? null
        const wasStarted = started
        cleanup()
        if (wasStarted && target) {
          if (target.blankTail) {
            controller.dispatch({
              type: 'movePaneToBlankTail',
              paneId,
              targetPageId: target.pageId,
              target: target.blankTail,
            })
          } else {
            controller.dispatch({
              type: 'movePane',
              paneId,
              targetPageId: target.pageId,
              targetPaneId: target.paneId,
              zone: target.zone,
            })
          }
        } else if (!wasStarted) {
          const live = controller.getSnapshot().state
          if (live?.collapsedPaneIds.includes(paneId)) {
            // A rolled-up title bar restores its window; full-screen expansion
            // is reserved for windows whose body is already visible.
            controller.dispatch({ type: 'toggleCollapsed', paneId })
          } else {
            controller.dispatch({ type: 'focusPane', paneId })
            controller.dispatch({ type: 'toggleExpand', paneId })
          }
        }
      }

      const cancel = (cancelEvent: PointerEvent) => {
        if (cancelEvent.pointerId === pointerId) cleanup()
      }

      const keyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key !== 'Escape' || stopped) return
        keyEvent.preventDefault()
        keyEvent.stopPropagation()
        cleanup()
      }

      const cancelFromBlur = () => cleanup()

      window.addEventListener('pointermove', move, { passive: false })
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', cancel)
      window.addEventListener('keydown', keyDown, true)
      window.addEventListener('blur', cancelFromBlur)
    },
    [controller],
  )

  const openNewWindowDialog = useCallback(
    (explicitAnchor?: string | null, explicitBlankTail?: BlankTailTarget | null) => {
      const live = controller.getSnapshot().state
      if (!live) return
      const active = live.pages.find((page) => page.id === live.activePageId) ?? live.pages[0]
      if (!active) return
      const activePanes = collectPaneIds(active.layout)
      const validExplicit =
        typeof explicitAnchor === 'string'
        && live.panes[explicitAnchor]
        && activePanes.includes(explicitAnchor)
          ? explicitAnchor
          : null
      const validFocus =
        live.focusedPaneId && activePanes.includes(live.focusedPaneId) ? live.focusedPaneId : null
      const anchorPaneId = validExplicit ?? validFocus ?? largestPaneId(active.layout)
      // No focus means a home-directory default even though the largest window
      // is used as the visible placement target. A right-clicked window and a
      // real focused window supply their own directory context.
      const contextPaneId = validExplicit ?? validFocus
      const sessions = controller.getSessionsSnapshot()
      const blankTail = explicitBlankTail
        ?? (contextPaneId && rootRef.current
          ? visibleBlankTailForPane(rootRef.current, contextPaneId)
          : null)
      const defaultDirectory =
        (contextPaneId ? paneDirectory(live, contextPaneId, sessions) : undefined)
        ?? controller.getSnapshot().home
        ?? '/'
      setPageMenu(null)
      setNewWindow({ pageId: active.id, anchorPaneId, defaultDirectory, blankTail })
    },
    [controller],
  )

  const requestClosePane = useCallback(
    (paneId: string) => {
      const live = controller.getSnapshot().state
      const pane = live?.panes[paneId]
      const app = pane && live ? live.apps[pane.appId] : undefined
      if (!live || !app) return
      if (app.kind === 'editor' && app.filePath) {
        const doc = live.documents[app.filePath]
        if (doc && isDocumentDirty(doc)) {
          if (!window.confirm(`“${doc.name}”有未保存的修改，关闭窗口会丢弃它。确定关闭吗？`)) return
        }
      }
      if (app.kind === 'terminal') void workbenchApi.ptyKill(paneId).catch(() => undefined)
      controller.dispatch({ type: 'closePane', paneId })
    },
    [controller],
  )

  const beginRenameWindow = useCallback((paneId: string) => {
    setRenamingPaneId(paneId)
  }, [])

  const finishRenameWindow = useCallback(
    (paneId: string, title: string | null) => {
      if (title !== null) controller.dispatch({ type: 'renameWindow', paneId, title })
      setRenamingPaneId((current) => (current === paneId ? null : current))
    },
    [controller],
  )

  const renderSession = useMemo(
    () =>
      typeof renderSlot === 'function'
        ? (owner?: Record<string, unknown>) => renderSlot(SESSION_SLOT, owner ?? {})
        : undefined,
    [renderSlot],
  )

  const contextValue = useMemo<WorkbenchContextValue | null>(() => {
    if (!snapshot.state) return null
    return {
      home,
      dispatch: controller.dispatch,
      controller,
      useSessions,
      useWorkspaces,
      useTheme,
      SessionProvider,
      beginWindowDrag,
      requestClosePane,
      openNewWindowDialog,
      beginRenameWindow,
      finishRenameWindow,
      renderSession,
    }
  }, [
    beginRenameWindow,
    beginWindowDrag,
    controller,
    finishRenameWindow,
    home,
    openNewWindowDialog,
    requestClosePane,
    renderSession,
    SessionProvider,
    useSessions,
    useTheme,
    useWorkspaces,
  ])

  const uiContextValue = useMemo<WorkbenchUiContextValue>(
    () => ({ renamingPaneId }),
    [renamingPaneId],
  )

  if (snapshot.booting) {
    return (
      <div className="aws-root" data-testid="agent-work-studio-booting">
        <div className="plugin-boot">
          <LoaderCircle size={18} className="spin" aria-hidden="true" />
          <span>正在加载工作台…</span>
        </div>
      </div>
    )
  }

  if (!state || !contextValue) {
    return (
      <div className="aws-root" ref={rootRef}>
        <div className="plugin-boot plugin-boot-error" role="alert">
          <TriangleAlert size={24} aria-hidden="true" />
          <strong>工作台没有启动成功</strong>
          <p>{snapshot.bootError ?? '无法读取工作台状态。'}</p>
          <button className="primary-button" type="button" onClick={() => controller.retryBoot()}>
            <RefreshCw size={13} /> 重试
          </button>
        </div>
      </div>
    )
  }

  const activePage = state.pages.find((page) => page.id === state.activePageId) ?? state.pages[0]

  const beginPageRename = (pageId: string, current: string) => {
    setPageMenu(null)
    pageRenameCancelRef.current = false
    setRenamingPageId(pageId)
    setPageRenameDraft(current)
  }

  const commitPageRename = (pageId: string) => {
    const next = pageRenameDraft.trim().slice(0, 40)
    if (next) controller.dispatch({ type: 'renamePage', pageId, name: next })
    setRenamingPageId(null)
  }

  const closeWorkspace = (pageId: string) => {
    if (state.pages.length <= 1) return
    const dirty = dirtyDocumentNamesInPage(state, pageId)
    if (dirty.length > 0) {
      const message = `下列文档有未保存的修改：\n${dirty.join('、')}\n关闭工作区会丢弃这些修改。确定关闭吗？`
      if (!window.confirm(message)) return
    }
    for (const paneId of terminalPaneIdsInPage(state, pageId)) {
      void workbenchApi.ptyKill(paneId).catch(() => undefined)
    }
    controller.dispatch({ type: 'deletePage', pageId })
  }

  const saveTitle = snapshot.saveError
    ? `保存失败：${snapshot.saveError}`
    : snapshot.saving
      ? '正在保存工作台状态'
      : '工作区与窗口布局会自动保存'

  const rootRect = rootRef.current?.getBoundingClientRect()
  const previewStyle =
    drag?.drop && rootRect
      ? {
          left: drag.drop.preview.left - rootRect.left,
          top: drag.drop.preview.top - rootRect.top,
          width: drag.drop.preview.width,
          height: drag.drop.preview.height,
        }
      : undefined
  const ghostStyle =
    drag && rootRect
      ? {
          left: Math.max(8, Math.min(drag.x - rootRect.left + 14, rootRect.width - 310)),
          top: Math.max(8, Math.min(drag.y - rootRect.top + 14, rootRect.height - 48)),
        }
      : undefined
  const pendingPage = drag?.pendingPageId
    ? state.pages.find((page) => page.id === drag.pendingPageId)
    : undefined

  return (
    <WorkbenchContext.Provider value={contextValue}>
      <WorkbenchUiContext.Provider value={uiContextValue}>
      <div
        ref={rootRef}
        className="aws-root"
        data-testid="agent-work-studio-panel"
        data-workbench-mode="on"
        data-window-dragging={drag ? 'true' : undefined}
      >
        <div className="home-workspace">
          <header className="home-pagebar workbench-topbar">
            <div className="workbench-brand" title="工作台模式">
              <PanelsTopLeft size={16} aria-hidden="true" />
              <span>工作台</span>
            </div>
            <nav className="page-tabs" aria-label="工作区" data-testid="page-tabs">
              {state.pages.map((page) => {
                const selected = page.id === activePage.id
                const label = workspaceLabel(page)
                const dropPending = drag?.pendingPageId === page.id
                return (
                  <div
                    className={`page-tab-shell ${selected ? 'is-active' : ''} ${
                      dropPending ? 'is-drop-pending' : ''
                    } ${renamingPageId === page.id ? 'is-renaming' : ''}`}
                    data-window-id={page.id}
                    data-workspace-tab-id={page.id}
                    key={page.id}
                    onContextMenu={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      setPageMenu({ pageId: page.id, x: event.clientX, y: event.clientY })
                    }}
                  >
                    {renamingPageId === page.id ? (
                      <input
                        className="page-tab-rename-input"
                        value={pageRenameDraft}
                        autoFocus
                        spellCheck={false}
                        aria-label={`重命名工作区：${label}`}
                        data-testid="page-tab-rename-input"
                        onFocus={(event) => event.currentTarget.select()}
                        onChange={(event) => setPageRenameDraft(event.target.value)}
                        onBlur={() => {
                          if (pageRenameCancelRef.current) {
                            pageRenameCancelRef.current = false
                            return
                          }
                          commitPageRename(page.id)
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            event.stopPropagation()
                            commitPageRename(page.id)
                          } else if (event.key === 'Escape') {
                            event.preventDefault()
                            event.stopPropagation()
                            pageRenameCancelRef.current = true
                            setRenamingPageId(null)
                          }
                        }}
                      />
                    ) : (
                      <button
                        className="page-tab"
                        type="button"
                        aria-current={selected ? 'page' : undefined}
                        aria-label={`${label}${selected ? '，当前工作区' : ''}${dropPending ? '，停留后切换' : ''}`}
                        aria-describedby={workspaceSessionStatusLabelId(page.id)}
                        title="单击切换工作区，双击或右键重命名"
                        data-testid={`page-tab-${page.id}`}
                        onClick={() => controller.dispatch({ type: 'setActivePage', pageId: page.id })}
                        onDoubleClick={() => beginPageRename(page.id, page.name)}
                      >
                        <span className="page-tab-label">{label}</span>
                        <WorkspaceSessionStatusIndicator
                          pageId={page.id}
                          useSessionStatus={useSessionStatus}
                        />
                      </button>
                    )}
                    <button
                      className="page-tab-close"
                      type="button"
                      aria-label={`关闭工作区：${label}`}
                      title={state.pages.length <= 1 ? '至少保留一个工作区' : '关闭工作区'}
                      disabled={state.pages.length <= 1}
                      data-testid={`close-window-${page.id}`}
                      onClick={() => closeWorkspace(page.id)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                )
              })}
            </nav>
            <button
              className="window-add-button"
              type="button"
              aria-label="新建空白工作区"
              title="新建空白工作区，随后点击 Session 或插件可直接放入"
              data-testid="add-page-button"
              onClick={() => controller.dispatch({ type: 'addPage' })}
            >
              <Plus size={14} />
              <span>新工作区</span>
            </button>
            <button
              className="window-add-button new-window-button"
              type="button"
              aria-label="新建窗口"
              title="选择窗口类型、初始设置和相对 focus 窗口的位置"
              data-testid="new-window-button"
              onClick={() => openNewWindowDialog()}
            >
              <SquarePlus size={14} aria-hidden="true" />
              <span>新建窗口</span>
            </button>
            <span className="topbar-spacer" />
            <span
              className={`plugin-save-state ${snapshot.saveError ? 'is-error' : ''}`}
              title={saveTitle}
              aria-live="polite"
            >
              {snapshot.saveError ? '保存失败' : snapshot.saving ? '保存中…' : '已保存'}
            </span>
            <button
              className="exit-workbench-button"
              type="button"
              aria-label="退出工作台模式"
              title="退出工作台模式"
              data-testid="exit-workbench-mode"
              onClick={() => controller.setModeEnabled(false)}
            >
              <LogOut size={13} aria-hidden="true" />
              <span>退出模式</span>
            </button>
          </header>
          <div className="home-pages">
            {state.pages.map((page) => (
              <PageSurface
                key={page.id}
                pageId={page.id}
                active={page.id === activePage.id}
                hostRegistry={paneHosts}
              />
            ))}
            <div
              ref={bindPaneLayer}
              className="pane-layer"
              data-pane-layer
            />
          </div>
        </div>

        {renderedPanes.map(({ paneId, pageId, allowBlankTail }) => createPortal(
          <PaneView
            paneId={paneId}
            pageId={pageId}
            allowBlankTail={allowBlankTail}
          />,
          paneHosts.hostFor(paneId),
          paneId,
        ))}

        {drag && rootRect && ghostStyle && (
          <div className="aws-drag-layer" aria-hidden="true">
            {drag.drop && previewStyle && (
              <div
                className={`aws-snap-preview is-${drag.drop.zone}`}
                data-testid="snap-preview"
                data-snap-zone={drag.drop.zone}
                data-drop-page-id={drag.drop.pageId}
                data-drop-pane-id={drag.drop.paneId ?? ''}
                style={previewStyle}
              >
                <span>
                  {drag.drop.blankTail
                    ? '填入下方空白区域'
                    : SNAP_LABEL[drag.drop.zone]}
                </span>
              </div>
            )}
            <div className="aws-drag-ghost" data-testid="window-drag-ghost" style={ghostStyle}>
              <GripVertical size={13} aria-hidden="true" />
              <span className="aws-drag-ghost-title">
                {automaticPaneTitle(state, drag.paneId, controller.getSessionsSnapshot())}
              </span>
              {!drag.drop && (
                <span className="aws-drag-ghost-hint">
                  {pendingPage ? `停留切换到“${workspaceLabel(pendingPage)}”` : '拖到目标窗口的一侧'}
                </span>
              )}
            </div>
          </div>
        )}

        {pageMenu && (() => {
          const page = state.pages.find((candidate) => candidate.id === pageMenu.pageId)
          if (!page) return null
          const label = workspaceLabel(page)
          return (
            <ContextMenu
              x={pageMenu.x}
              y={pageMenu.y}
              label={`${label} 工作区菜单`}
              onClose={() => setPageMenu(null)}
              items={[
                {
                  id: 'new-workspace',
                  label: '新建工作区',
                  icon: Plus,
                  onSelect: () => controller.dispatch({ type: 'addPage' }),
                },
                {
                  id: 'rename',
                  label: '重命名',
                  icon: Pencil,
                  separatorBefore: true,
                  onSelect: () => beginPageRename(page.id, page.name),
                },
                {
                  id: 'close',
                  label: '关闭',
                  icon: Trash2,
                  danger: true,
                  disabled: state.pages.length <= 1,
                  separatorBefore: true,
                  onSelect: () => closeWorkspace(page.id),
                },
              ]}
            />
          )
        })()}

        {newWindow && (
          <NewWindowDialog
            pageId={newWindow.pageId}
            anchorPaneId={newWindow.anchorPaneId}
            defaultDirectory={newWindow.defaultDirectory}
            blankTail={newWindow.blankTail}
            onClose={() => setNewWindow(null)}
          />
        )}
      </div>
      </WorkbenchUiContext.Provider>
    </WorkbenchContext.Provider>
  )
}
