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
  Settings2,
  SquarePlus,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react'
import type { BlankTailTarget, LayoutNode, SnapZone, WorkbenchState } from '../../shared/types'
import { SESSION_SLOT } from '../constants'
import type { WorkbenchController } from '../workbenchController'
import {
  collectPaneIds,
  largestPaneId,
  paneLeafTailPermissions,
} from './state/layout'
import {
  detectShortcutPlatform,
  matchShortcutAction,
  shortcutYieldsToTypingSurface,
  type ShortcutActionId,
} from '../../shared/shortcuts'
import { directionalFocusPane, type FocusDirection } from './state/focusNavigation'
import { isDocumentDirty, paneDirectory } from './state/workbench'
import {
  cancelPaneEditFocus,
  isShortcutEditableApp,
  preferredShortcutPane,
  requestPaneEditFocus,
} from './state/paneEditFocus'
import { automaticPaneTitle, workspaceLabel } from './state/windowPresentation'
import {
  captureDropGeometry,
  previewStateForDrop,
  probeDropTarget,
  sameDropTarget,
  type DropGeometry,
  type DropTarget,
} from './dropTarget'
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
import { SettingsDialog } from './components/SettingsDialog'
import { PaneHostRegistry } from './paneHosts'
import { useDormantPageIds } from './runtime/useDormantPages'
import {
  WorkspaceSessionStatusIndicator,
  workspaceSessionStatusLabelId,
} from './components/WorkspaceSessionStatus'

export interface WorkbenchPanelProps {
  controller: WorkbenchController
  /** The exact standard/props face DSH gave this `main` slot occupant. */
  dsh: any
}

interface WorkspaceDragState {
  paneId: string
  drop: DropTarget | null
  pendingPageId: string | null
  /** Temporary layout shown while dragging; never committed until release. */
  previewState: WorkbenchState | null
}

interface GhostBounds {
  left: number
  top: number
  width: number
  height: number
}

interface PageTabDragState {
  pageId: string
  insertionIndex: number
}

function layoutTopology(node: LayoutNode | null | undefined): string {
  if (!node) return ''
  if (node.type === 'pane') return `pane:${node.paneId}`
  return `${node.direction}(${layoutTopology(node.first)},${layoutTopology(node.second)})`
}

function isTypingShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(target.closest(
    'input, textarea, select, [contenteditable=""], [contenteditable="true"], '
    + '[contenteditable="plaintext-only"], [role="textbox"], .cm-editor, .monaco-editor, '
    + '[data-workbench-keyboard-passthrough]',
  ))
}

function focusDirectionForAction(action: ShortcutActionId): FocusDirection | null {
  if (action === 'focus.up') return 'up'
  if (action === 'focus.down') return 'down'
  if (action === 'focus.left') return 'left'
  if (action === 'focus.right') return 'right'
  return null
}

const SNAP_LABEL: Record<SnapZone, string> = {
  left: '放入左半区',
  right: '放入右半区',
  top: '放入上半区',
  bottom: '放入下半区',
  fill: '放入空白工作区',
}

/** Let rapid pointer sweeps cross several targets without reflowing each one. */
const DRAG_PREVIEW_SETTLE_MS = 110

function placeDragGhost(
  node: HTMLDivElement | null,
  bounds: GhostBounds | null,
  clientX: number,
  clientY: number,
): void {
  if (!node || !bounds) return
  const left = Math.max(8, Math.min(clientX - bounds.left + 14, bounds.width - 310))
  const top = Math.max(8, Math.min(clientY - bounds.top + 14, bounds.height - 48))
  node.style.transform = `translate3d(${left}px, ${top}px, 0)`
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
  const ghostRef = useRef<HTMLDivElement>(null)
  const ghostBoundsRef = useRef<GhostBounds | null>(null)
  const ghostPointRef = useRef<{ x: number; y: number } | null>(null)
  const [paneHosts] = useState(() => new PaneHostRegistry())
  const layoutMotionRef = useRef<{
    pageId: string | null
    topology: string
    index: number
  }>({ pageId: null, topology: '', index: -1 })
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
  const [settingsOpen, setSettingsOpen] = useState(false)
  const closeSettings = useCallback(() => setSettingsOpen(false), [])
  const [pageTabDrag, setPageTabDrag] = useState<PageTabDragState | null>(null)
  const pageTabSuppressClickRef = useRef(false)
  const [focusTicket, setFocusTicket] = useState<{ paneId: string } | null>(null)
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
  const liveState = snapshot.state
  const state = drag?.previewState ?? liveState
  const home = snapshot.home ?? '/'
  const dormancyPageIds = useMemo(
    () => (liveState?.pages ?? []).map((page) => page.id),
    [liveState?.pages],
  )
  const dormantPageIds = useDormantPageIds(
    dormancyPageIds,
    liveState?.activePageId ?? '',
    liveState?.settings?.idleUnloadSeconds ?? 300,
  )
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
  const activePageId = state?.activePageId ?? null
  const activePageForMotion = state?.pages.find((page) => page.id === activePageId) ?? state?.pages[0]
  const activePageIndex = activePageForMotion ? (state?.pages.indexOf(activePageForMotion) ?? -1) : -1
  const activeTopology = layoutTopology(activePageForMotion?.layout)
  const previewReflow = drag !== null

  useEffect(() => {
    paneHosts.retain(paneIds)
  }, [paneHosts, paneIds])

  useEffect(() => {
    const paneId = drag?.paneId
    if (!paneId) return
    const host = paneHosts.hostFor(paneId)
    host.setAttribute('data-pane-dragging', 'true')
    return () => {
      host.removeAttribute('data-pane-dragging')
    }
  }, [drag?.paneId, paneHosts])

  useLayoutEffect(() => {
    if (!drag) return
    const point = ghostPointRef.current
    placeDragGhost(
      ghostRef.current,
      ghostBoundsRef.current,
      point?.x ?? 0,
      point?.y ?? 0,
    )
  }, [drag?.paneId])

  useLayoutEffect(() => {
    const previous = layoutMotionRef.current
    const direction = activePageId !== null && previous.pageId !== null && previous.pageId !== activePageId
      ? (activePageIndex >= previous.index ? 'next' as const : 'previous' as const)
      : undefined
    const animateReflow = previous.pageId === activePageId
      && previous.pageId !== null
      && previous.topology !== activeTopology
    paneHosts.updateLayout(
      renderedPanes,
      activePageId,
      state?.expandedPaneId ?? null,
      { workspaceDirection: direction, animateReflow, previewReflow },
    )
    layoutMotionRef.current = {
      pageId: activePageId,
      topology: activeTopology,
      index: activePageIndex,
    }
  }, [
    paneHosts,
    renderedPanes,
    activePageId,
    activeTopology,
    activePageIndex,
    state?.expandedPaneId,
    previewReflow,
  ])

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

  useEffect(() => {
    const platform = detectShortcutPlatform()
    const onShortcut = (event: KeyboardEvent) => {
      cancelPaneEditFocus()
      if (event.defaultPrevented || event.isComposing || event.repeat) return
      if (document.querySelector(
        '.aws-settings-layer, .aws-dialog-layer, .aws-menu-layer, .editor-settings-layer',
      )) {
        return
      }
      const live = controller.getSnapshot().state
      if (!live?.modeEnabled) return
      const action = matchShortcutAction(event, live.settings.shortcuts, platform)
      if (!action) return
      const typing = isTypingShortcutTarget(event.target)
      // `+`/`-` stay ordinary text while typing. Window switching and
      // workspace switching intercept typing surfaces, including recorded
      // bindings without modifiers, so a keyboard switch never gets swallowed
      // by the editor, terminal or Session composer that currently has focus.
      if (typing && shortcutYieldsToTypingSurface(action)) return
      event.preventDefault()
      event.stopPropagation()
      const focused = live.focusedPaneId && live.panes[live.focusedPaneId]
        ? live.focusedPaneId
        : null
      const activePage = live.pages.find((page) => page.id === live.activePageId)

      if (action.startsWith('workspace.')) {
        let target: (typeof live.pages)[number] | undefined
        if (action === 'workspace.previous' || action === 'workspace.next') {
          const index = live.pages.findIndex((page) => page.id === live.activePageId)
          if (index < 0) return
          const targetIndex = index + (action === 'workspace.next' ? 1 : -1)
          target = live.pages[targetIndex]
        } else {
          const direct = Number(action.slice('workspace.'.length))
          if (Number.isInteger(direct) && direct >= 1 && direct <= 9) {
            target = live.pages[direct - 1]
          }
        }
        if (!target) return
        if (target.id !== live.activePageId) {
          controller.dispatch({ type: 'setActivePage', pageId: target.id })
        }
        const next = controller.getSnapshot().state
        if (!next || next.activePageId !== target.id) return
        const paneId = preferredShortcutPane(next)
        if (!paneId) return
        if (next.focusedPaneId !== paneId) {
          controller.dispatch({ type: 'focusPane', paneId })
        }
        setFocusTicket({ paneId })
        return
      }
      if (action === 'pane.fullscreen') {
        if (focused && !live.collapsedPaneIds.includes(focused)) {
          controller.dispatch({ type: 'toggleExpand', paneId: focused })
        }
        return
      }
      if (action === 'pane.collapse') {
        if (focused && !live.collapsedPaneIds.includes(focused)) {
          controller.dispatch({ type: 'toggleCollapsed', paneId: focused })
        }
        return
      }
      const direction = focusDirectionForAction(action)
      if (!direction || !activePage?.layout) return
      const canvas = document.querySelector<HTMLElement>('.aws-root .home-pages')
      const rect = canvas?.getBoundingClientRect()
      const next = directionalFocusPane(
        activePage.layout,
        new Set(live.collapsedPaneIds),
        focused,
        direction,
        rect && rect.width > 0 && rect.height > 0
          ? { width: rect.width, height: rect.height }
          : undefined,
      )
      if (next && next !== focused) {
        controller.dispatch({ type: 'focusPane', paneId: next, clearExpanded: true })
        setFocusTicket({ paneId: next })
      }
    }
    window.addEventListener('keydown', onShortcut, true)
    return () => window.removeEventListener('keydown', onShortcut, true)
  }, [controller])

  useEffect(() => {
    if (!focusTicket) return
    const live = controller.getSnapshot().state
    if (!live || live.focusedPaneId !== focusTicket.paneId) return
    const pane = live.panes[focusTicket.paneId]
    const app = pane ? live.apps[pane.appId] : undefined
    const active = document.activeElement
    const activeInsideTarget = active instanceof Element
      && active.closest('[data-pane-frame]')?.getAttribute('data-pane-frame') === focusTicket.paneId
    if (
      !isShortcutEditableApp(app)
      || live.collapsedPaneIds.includes(focusTicket.paneId)
    ) {
      // Unsupported or rolled-up windows still move the focus ring, but the
      // previous text caret must not keep receiving keystrokes meant for them.
      if (!activeInsideTarget && active instanceof HTMLElement && active !== document.body) {
        active.blur()
      }
      return
    }
    if (app?.kind === 'editor' && app.markdownViewMode === 'read') {
      // Keyboard switching enters editing: a Markdown window parked in read
      // mode returns to its inline-edit surface before taking focus.
      controller.dispatch({ type: 'setMarkdownViewMode', paneId: focusTicket.paneId, mode: 'edit' })
    }
    // Blur the previous pane first so a slow editor load cannot swallow typed
    // characters before the new target actually takes focus.
    if (!activeInsideTarget && active instanceof HTMLElement && active !== document.body) {
      active.blur()
    }
    requestPaneEditFocus(focusTicket.paneId)
  }, [focusTicket, controller])

  useEffect(() => {
    // A pending pane-focus handoff is for the last keyboard switch only. Once
    // the user clicks anywhere, a slow-loading editor/terminal must not steal
    // focus back later.
    const cancel = () => cancelPaneEditFocus()
    window.addEventListener('pointerdown', cancel, true)
    return () => window.removeEventListener('pointerdown', cancel, true)
  }, [])

  const beginWindowDrag = useCallback(
    (paneId: string, event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || event.isPrimary === false) return
      event.preventDefault()
      const animatingAtStart = paneHosts.isAnimatingPane(paneId)
      const pointerId = event.pointerId
      const startX = event.clientX
      const startY = event.clientY
      let lastX = startX
      let lastY = startY
      let started = false
      let stopped = false
      let movedDuringMotion = false
      let dragState: WorkspaceDragState | null = null
      let hoverTimer: number | undefined
      let pendingPageId: string | null = null
      let publishFrame = 0
      let previewTimer: number | undefined
      let previewDrop: DropTarget | null = null
      let baseState: WorkbenchState | null = null
      let geometry: DropGeometry | null = null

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

      const clearPreviewTimer = () => {
        if (previewTimer === undefined) return
        window.clearTimeout(previewTimer)
        previewTimer = undefined
      }

      const cleanup = () => {
        if (stopped) return
        stopped = true
        clearHoverTimer()
        clearPreviewTimer()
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
        ghostPointRef.current = { x: clientX, y: clientY }
        placeDragGhost(ghostRef.current, ghostBoundsRef.current, clientX, clientY)
        const liveState = controller.getSnapshot().state
        if (!liveState) return cleanup()
        let resetGeometry = false
        if (
          baseState === null
          || baseState.activePageId !== liveState.activePageId
          || baseState.pages !== liveState.pages
        ) {
          baseState = liveState
          geometry = rootRef.current ? captureDropGeometry(rootRef.current, liveState) : null
          resetGeometry = true
        }
        if (!geometry) {
          clearPreviewTimer()
          previewDrop = null
          dragState = {
            ...dragState,
            drop: null,
            pendingPageId: null,
            previewState: null,
          }
          setDrag({ ...dragState })
          return
        }
        const result = probeDropTarget(geometry, clientX, clientY, paneId)
        const dropChanged = resetGeometry || !sameDropTarget(dragState.drop, result.drop)
        const pendingChanged = dragState.pendingPageId !== result.pendingPageId
        // Pointers move far more often than the drop target changes. Keep the
        // ghost on its own compositor transform and avoid a React render of
        // the whole workbench for every pointer sample.
        if (!dropChanged && !pendingChanged) return
        dragState = {
          ...dragState,
          drop: result.drop,
          pendingPageId: result.pendingPageId,
        }
        if (dropChanged && !sameDropTarget(result.drop, previewDrop)) {
          clearPreviewTimer()
          const timerDrop = result.drop
          // Reflowing real DSH/WebView windows is expensive. Only paint the
          // new target once it has stayed under the pointer briefly; the
          // floating tag and the eventual drop still react immediately.
          previewTimer = window.setTimeout(() => {
            previewTimer = undefined
            if (stopped || !dragState || !baseState) return
            if (!sameDropTarget(dragState.drop, timerDrop)) return
            previewDrop = timerDrop
            dragState = {
              ...dragState,
              previewState: previewStateForDrop(baseState, paneId, timerDrop),
            }
            setDrag({ ...dragState })
          }, DRAG_PREVIEW_SETTLE_MS)
        } else if (dropChanged) {
          clearPreviewTimer()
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
              baseState = null
              geometry = null
              clearPreviewTimer()
              previewDrop = null
              if (dragState) {
                dragState = {
                  ...dragState,
                  drop: null,
                  pendingPageId: null,
                  previewState: null,
                }
              }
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
        if (animatingAtStart) {
          // Clicks still toggle fullscreen during the short enter/exit motion,
          // but a drag gesture must not move or remount a window mid-flight.
          if (Math.hypot(lastX - startX, lastY - startY) >= 5) movedDuringMotion = true
          return
        }
        if (!started) {
          if (Math.hypot(lastX - startX, lastY - startY) < 5) return
          started = true
          document.body.classList.add('is-moving-window')
          const rootRect = rootRef.current?.getBoundingClientRect()
          ghostBoundsRef.current = rootRect
            ? {
                left: rootRect.left,
                top: rootRect.top,
                width: rootRect.width,
                height: rootRect.height,
              }
            : null
          ghostPointRef.current = { x: lastX, y: lastY }
          dragState = {
            paneId,
            drop: null,
            pendingPageId: null,
            previewState: null,
          }
          setDrag({ ...dragState })
        }
        moveEvent.preventDefault()
        schedulePublish()
      }

      const up = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== pointerId) return
        if (movedDuringMotion) {
          cleanup()
          return
        }
        if (started && publishFrame) {
          cancelPublishFrame()
          publishAt(lastX, lastY)
        }
        const target = dragState?.drop ?? null
        const wasStarted = started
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
          // Commit before clearing the preview so an unbatched render never
          // flashes the old layout between pointerup and the controller commit.
          cleanup()
          return
        }
        cleanup()
        if (!wasStarted) {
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
    [controller, paneHosts],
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

  const beginPageTabDrag = useCallback((pageId: string, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || event.isPrimary === false) return
    const tabs = rootRef.current?.querySelector<HTMLElement>('.page-tabs')
    const order = controller.getSnapshot().state?.pages.map((page) => page.id) ?? []
    const fromIndex = order.indexOf(pageId)
    if (!tabs || fromIndex < 0) return
    const pointerId = event.pointerId
    const startX = event.clientX
    const startY = event.clientY
    let lastX = startX
    let active = false
    let insertionIndex = fromIndex
    let frame = 0

    const computeInsertion = (clientX: number): number => {
      const shells = [...tabs.querySelectorAll<HTMLElement>('[data-workspace-tab-id]')]
      for (let index = 0; index < shells.length; index++) {
        const rect = shells[index].getBoundingClientRect()
        if (clientX < rect.left + rect.width / 2) return index
      }
      return shells.length
    }
    const cleanup = () => {
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      document.body.classList.remove('is-reordering-page')
    }
    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return
      lastX = moveEvent.clientX
      if (!active) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 5) return
        active = true
        document.body.classList.add('is-reordering-page')
      }
      moveEvent.preventDefault()
      const tabsRect = tabs.getBoundingClientRect()
      if (lastX < tabsRect.left + 24) tabs.scrollLeft = Math.max(0, tabs.scrollLeft - 14)
      else if (lastX > tabsRect.right - 24) tabs.scrollLeft += 14
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (!active) return
        insertionIndex = computeInsertion(lastX)
        setPageTabDrag({ pageId, insertionIndex })
      })
    }
    const up = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return
      cleanup()
      if (!active) {
        setPageTabDrag(null)
        return
      }
      pageTabSuppressClickRef.current = true
      window.setTimeout(() => {
        pageTabSuppressClickRef.current = false
      }, 0)
      insertionIndex = computeInsertion(upEvent.clientX)
      setPageTabDrag(null)
      const targetIndex = Math.max(
        0,
        Math.min(order.length - 1, insertionIndex > fromIndex ? insertionIndex - 1 : insertionIndex),
      )
      if (targetIndex !== fromIndex) {
        controller.dispatch({ type: 'reorderPage', pageId, toIndex: targetIndex })
      }
    }
    const cancel = () => {
      cleanup()
      setPageTabDrag(null)
    }
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
  }, [controller])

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
    if (!liveState || liveState.pages.length <= 1) return
    const dirty = dirtyDocumentNamesInPage(liveState, pageId)
    if (dirty.length > 0) {
      const message = `下列文档有未保存的修改：\n${dirty.join('、')}\n关闭工作区会丢弃这些修改。确定关闭吗？`
      if (!window.confirm(message)) return
    }
    controller.dispatch({ type: 'deletePage', pageId })
  }

  const saveTitle = snapshot.saveError
    ? `保存失败：${snapshot.saveError}`
    : snapshot.saving
      ? '正在保存工作台状态'
      : '工作区与窗口布局会自动保存'

  const pendingPage = drag?.pendingPageId
    ? state.pages.find((page) => page.id === drag.pendingPageId)
    : undefined
  const pageDragFromIndex = pageTabDrag
    ? state.pages.findIndex((page) => page.id === pageTabDrag.pageId)
    : -1
  const pageDragWouldMove = Boolean(
    pageTabDrag
    && pageDragFromIndex >= 0
    && pageTabDrag.insertionIndex !== pageDragFromIndex
    && pageTabDrag.insertionIndex !== pageDragFromIndex + 1,
  )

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
              {state.pages.map((page, index) => {
                const selected = page.id === activePage.id
                const label = workspaceLabel(page)
                const name = page.name.trim() || '未命名工作区'
                const dropPending = drag?.pendingPageId === page.id
                const draggingThisPage = pageTabDrag?.pageId === page.id
                const dropBefore = pageDragWouldMove && pageTabDrag?.insertionIndex === index
                const dropAfter = pageDragWouldMove
                  && index === state.pages.length - 1
                  && pageTabDrag?.insertionIndex === state.pages.length
                const dormant = dormantPageIds.has(page.id)
                return (
                  <div
                    className={`page-tab-shell ${selected ? 'is-active' : ''} ${
                      dropPending ? 'is-drop-pending' : ''
                    } ${renamingPageId === page.id ? 'is-renaming' : ''} ${
                      draggingThisPage ? 'is-tab-dragging' : ''
                    } ${dropBefore ? 'is-reorder-before' : ''} ${
                      dropAfter ? 'is-reorder-after' : ''
                    }`}
                    data-window-id={page.id}
                    data-workspace-tab-id={page.id}
                    data-workspace-no={page.workspaceNo}
                    data-dormant={dormant ? 'true' : undefined}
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
                        aria-label={`${label}${selected ? '，当前工作区' : ''}${
                          dormant ? '，已休眠' : ''
                        }${dropPending ? '，停留后切换' : ''}`}
                        aria-describedby={workspaceSessionStatusLabelId(page.id)}
                        title={dormant
                          ? '工作区已休眠，单击恢复；拖动重排，双击或右键重命名'
                          : '单击切换工作区，拖动重排，双击或右键重命名'}
                        data-testid={`page-tab-${page.id}`}
                        onPointerDown={(event) => beginPageTabDrag(page.id, event)}
                        onClick={(event) => {
                          if (pageTabSuppressClickRef.current) {
                            event.preventDefault()
                            event.stopPropagation()
                            return
                          }
                          controller.dispatch({ type: 'setActivePage', pageId: page.id })
                        }}
                        onDoubleClick={() => beginPageRename(page.id, page.name)}
                      >
                        <span className="page-tab-label">{name}</span>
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
            <button
              className="window-add-button workbench-settings-button"
              type="button"
              aria-label="打开工作台设置"
              title="工作台设置：工作台、控制台、编辑器、文件窗口与快捷键"
              data-testid="workbench-settings-button"
              onClick={() => {
                setPageMenu(null)
                setSettingsOpen(true)
              }}
            >
              <Settings2 size={14} aria-hidden="true" />
              <span>设置</span>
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
                page={page}
                collapsedPaneIds={state.collapsedPaneIds}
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
            dormant={dormantPageIds.has(pageId)}
            previewState={drag?.previewState ?? undefined}
          />,
          paneHosts.hostFor(paneId),
          paneId,
        ))}

        {drag && (
          <div className="aws-drag-layer" aria-hidden="true">
            <div ref={ghostRef} className="aws-drag-ghost" data-testid="window-drag-ghost">
              <GripVertical size={13} aria-hidden="true" />
              <span className="aws-drag-ghost-title">
                {automaticPaneTitle(state, drag.paneId, controller.getSessionsSnapshot())}
              </span>
              <span className="aws-drag-ghost-hint">
                {drag.drop
                  ? drag.drop.blankTail
                    ? '填入下方空白区域'
                    : SNAP_LABEL[drag.drop.zone]
                  : pendingPage
                    ? `停留切换到“${workspaceLabel(pendingPage)}”`
                    : '拖到目标窗口的一侧'}
              </span>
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
        {settingsOpen && <SettingsDialog onClose={closeSettings} />}
      </div>
      </WorkbenchUiContext.Provider>
    </WorkbenchContext.Provider>
  )
}
