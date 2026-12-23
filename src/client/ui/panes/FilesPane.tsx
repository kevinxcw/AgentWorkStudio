import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  File,
  FileCode2,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Globe2,
  Image as ImageIcon,
  LoaderCircle,
  Pencil,
  Presentation,
  RefreshCw,
  Scissors,
  Trash2,
  X,
} from 'lucide-react'
import type { FileEntry, FileEntryKind, FileOperationResult } from '../../../shared/types'
import { formatHomePath, parentDirectory, resolveUserPath } from '../../../shared/paths'
import { isHtmlPath } from '../../../shared/fileKinds'
import { useWorkbench, useWorkbenchState } from '../components/WorkbenchContext'
import { ContextMenu, type ContextMenuItem } from '../components/ContextMenu'
import { FileOperationDialog } from '../components/FileOperationDialog'
import { MoveDestinationDialog } from '../components/MoveDestinationDialog'
import { requestHtmlPreviewRefresh } from '../state/htmlPreviewRefresh'
import {
  consumeCutClipboard,
  clearFileTreeClipboard,
  getFileTreeClipboard,
  remapFileTreeClipboard,
  setFileTreeClipboard,
  subscribeFileTreeClipboard,
} from '../state/fileClipboard'
import { requestFileTreeRefresh, subscribeFileTreeRefresh } from '../state/fileTreeRefresh'
import { baseName } from '../state/workbench'
import { errorMessage, workbenchApi } from '../../api'

function messageOf(error: unknown): string {
  return errorMessage(error)
}

/**
 * Directory listings are derived data, not user intent: keep them in memory
 * across component remounts so a layout resize never flashes an empty tree.
 * The durable expansion paths and scroll offset live in workbench state.
 * Mutations invalidate this cache and notify every mounted Files window.
 */
const directoryCache = new Map<string, Map<string, FileEntry[]>>()

function cacheForPane(paneId: string): Map<string, FileEntry[]> {
  let cache = directoryCache.get(paneId)
  if (!cache) {
    cache = new Map()
    directoryCache.set(paneId, cache)
  }
  return cache
}

function invalidateDirectoryCache(): void {
  directoryCache.clear()
}

const FILE_DRAG_MIME = 'application/x-agent-work-studio-file-path'
/** The drag source is app-wide so two Files windows can transfer an entry. */
let activeFileDragPath: string | null = null

function iconForFile(name: string) {
  const lower = name.toLowerCase()
  if (/\.(?:png|jpe?g|gif|webp|avif|bmp|svg)$/.test(lower)) {
    return ImageIcon
  }
  if (lower.endsWith('.xlsx')) return FileSpreadsheet
  if (lower.endsWith('.pptx')) return Presentation
  if (lower.endsWith('.pdf') || lower.endsWith('.docx')) return FileText
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return Globe2
  if (
    lower.endsWith('.md') ||
    lower.endsWith('.txt') ||
    lower.endsWith('.json') ||
    lower.endsWith('.yml') ||
    lower.endsWith('.yaml') ||
    lower.endsWith('.toml')
  ) {
    return FileText
  }
  return FileCode2
}

function pathIsWithin(path: string, parent: string): boolean {
  return path === parent || (parent !== '/' && path.startsWith(`${parent}/`))
}

function remapOnePath(path: string, from: string, to: string): string {
  if (path === from) return to
  if (from !== '/' && path.startsWith(`${from}/`)) return `${to}${path.slice(from.length)}`
  return path
}

function canMoveInto(sourcePath: string, targetDirectory: string): boolean {
  if (parentDirectory(sourcePath) === targetDirectory) return false
  return targetDirectory !== sourcePath && !targetDirectory.startsWith(`${sourcePath}/`)
}

type OperationKind = 'create' | 'rename' | 'move' | 'copy' | 'paste' | 'delete'

interface CreateDraft {
  kind: FileEntryKind
  parentPath: string
  value: string
  error: string | null
}

interface RenameDraft {
  entry: FileEntry
  value: string
  error: string | null
}

interface DecisionRequest {
  title: string
  message: string
  detail?: string
  confirmLabel: string
  cancelLabel: string
  tone?: 'default' | 'danger'
}

interface EntryMenu {
  x: number
  y: number
  entry?: FileEntry
}

export const FilesPane = memo(function FilesPane({ paneId }: { paneId: string }) {
  const { home, dispatch, controller } = useWorkbench()
  const app = useWorkbenchState((state) => {
    const pane = state.panes[paneId]
    return pane ? state.apps[pane.appId] : undefined
  })
  const workspaceRoot = useWorkbenchState((state) => state.workspaceRoot)
  const root = (app?.kind === 'files' ? app.fileRoot : undefined) ?? workspaceRoot
  // A saved root may be a symlink spelling (for example `/tmp/...`) while
  // directory listings use real paths. Keep the display spelling, but use the
  // canonical spelling when matching a selected entry's parent to the root.
  const [canonicalRoot, setCanonicalRoot] = useState(root)
  const showHidden = app?.kind === 'files' && app.showHidden === true
  // Read the saved tree state when this mounted tree needs it; expanding or
  // scrolling writes persistence without forcing the whole tree to rerender.
  const paneUi = controller.getSnapshot().state?.paneUi[paneId]
  const uiRef = useRef(paneUi)
  uiRef.current = paneUi
  const [children, setChildren] = useState<Record<string, FileEntry[]>>({})
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const expandedRef = useRef(expanded)
  const [loading, setLoading] = useState<Record<string, boolean>>({})
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})
  const [reloadNonce, setReloadNonce] = useState(0)
  const treeRef = useRef<HTMLDivElement>(null)
  const previousRootRef = useRef<string | null>(null)
  const scrollRestoredRef = useRef(false)
  const scrollValueRef = useRef(0)
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const treeEpochRef = useRef(0)
  const loadSequencesRef = useRef<Record<string, number>>({})
  const [editingRoot, setEditingRoot] = useState(false)
  const [rootDraft, setRootDraft] = useState(root)
  const [rootBusy, setRootBusy] = useState(false)
  const [rootError, setRootError] = useState<string | null>(null)
  const [browsing, setBrowsing] = useState(false)
  const [menu, setMenu] = useState<EntryMenu | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [operationError, setOperationError] = useState<string | null>(null)
  const [busyOperation, setBusyOperation] = useState<OperationKind | null>(null)
  const busyRef = useRef(false)
  const [selectedEntry, setSelectedEntry] = useState<FileEntry | null>(null)
  const selectedEntryRef = useRef<FileEntry | null>(selectedEntry)
  selectedEntryRef.current = selectedEntry
  const [createDraft, setCreateDraft] = useState<CreateDraft | null>(null)
  const createDraftRef = useRef<CreateDraft | null>(createDraft)
  createDraftRef.current = createDraft
  const [renameDraft, setRenameDraft] = useState<RenameDraft | null>(null)
  const renameDraftRef = useRef<RenameDraft | null>(renameDraft)
  renameDraftRef.current = renameDraft
  const createInputRef = useRef<HTMLInputElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const pendingFocusRef = useRef<string | null>(null)
  const [draggingPath, setDraggingPath] = useState<string | null>(null)
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null)
  const [decision, setDecision] = useState<DecisionRequest | null>(null)
  const decisionResolveRef = useRef<((accepted: boolean) => void) | null>(null)
  const [moveDialog, setMoveDialog] = useState<FileEntry | null>(null)
  const clipboard = useSyncExternalStore(
    subscribeFileTreeClipboard,
    getFileTreeClipboard,
    getFileTreeClipboard,
  )

  useEffect(() => {
    let cancelled = false
    setCanonicalRoot(root)
    if (!root) return
    void workbenchApi.statPath(root)
      .then((info) => {
        if (!cancelled && info.kind === 'directory') setCanonicalRoot(info.path)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [root])

  const loadDir = useCallback(async (path: string) => {
    const epoch = treeEpochRef.current
    const sequence = (loadSequencesRef.current[path] ?? 0) + 1
    loadSequencesRef.current[path] = sequence
    setLoading((previous) => ({ ...previous, [path]: true }))
    setErrors((previous) => {
      const next = { ...previous }
      delete next[path]
      return next
    })
    try {
      const entries = await workbenchApi.listDir(path)
      if (epoch !== treeEpochRef.current || loadSequencesRef.current[path] !== sequence) return
      cacheForPane(paneId).set(path, entries)
      setChildren((previous) => ({ ...previous, [path]: entries }))
      setLoading((previous) => ({ ...previous, [path]: false }))
    } catch (error) {
      if (epoch !== treeEpochRef.current || loadSequencesRef.current[path] !== sequence) return
      setErrors((previous) => ({ ...previous, [path]: messageOf(error) }))
      setLoading((previous) => ({ ...previous, [path]: false }))
    }
  }, [paneId])

  // Another window's mutation invalidates listings in every mounted Files pane.
  useEffect(() => subscribeFileTreeRefresh(() => {
    treeEpochRef.current++
    loadSequencesRef.current = {}
    invalidateDirectoryCache()
    setReloadNonce((value) => value + 1)
  }), [])

  // Let a pending modal promise settle if this pane unmounts mid-question.
  useEffect(() => () => {
    decisionResolveRef.current?.(false)
    decisionResolveRef.current = null
  }, [])

  useEffect(() => () => {
    if (activeFileDragPath && draggingPath === activeFileDragPath) activeFileDragPath = null
  }, [draggingPath])

  useEffect(() => {
    const cache = cacheForPane(paneId)
    const previousRoot = previousRootRef.current
    const rootChanged = previousRoot !== null && previousRoot !== root
    setPreviewError(null)
    setOperationError(null)
    if (rootChanged) {
      cache.clear()
      setSelectedEntry(null)
      setCreateDraft(null)
      setRenameDraft(null)
      setEditingRoot(false)
    }
    // Keep the in-memory cache for this pane even when the displayed root is a
    // symlink (/tmp vs /private/tmp on macOS): entries use real paths, while
    // reducer state keeps the user-chosen root spelling.
    const cached: Record<string, FileEntry[]> = Object.fromEntries(cache)
    setChildren(cached)
    let nextExpanded: Record<string, boolean> = {}
    if (rootChanged) {
      nextExpanded = {}
    } else if (previousRoot === null) {
      for (const path of uiRef.current?.filesExpandedPaths ?? []) {
        nextExpanded[path] = true
      }
    } else {
      nextExpanded = { ...expandedRef.current }
    }
    previousRootRef.current = root
    expandedRef.current = nextExpanded
    setExpanded(nextExpanded)
    setLoading({})
    setErrors({})
    if (!rootChanged) {
      scrollValueRef.current = rootChanged ? 0 : (uiRef.current?.filesScrollTop ?? 0)
    } else {
      scrollValueRef.current = 0
    }
    scrollRestoredRef.current = false
    if (root) {
      void loadDir(root)
      for (const path of Object.keys(nextExpanded)) {
        if (path !== root) void loadDir(path)
      }
    }
    // `paneUi` is read as a restored snapshot only; live changes are written by
    // this component and must not trigger a tree reset.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, reloadNonce, loadDir, paneId])

  useEffect(() => {
    const anyLoading = Object.values(loading).some(Boolean)
    if (scrollRestoredRef.current || anyLoading) return
    const tree = treeRef.current
    if (!tree) return
    const saved = scrollValueRef.current
    const frame = requestAnimationFrame(() => {
      tree.scrollTop = saved
      scrollRestoredRef.current = true
    })
    return () => cancelAnimationFrame(frame)
  }, [children, loading, root, reloadNonce])

  useEffect(
    () => () => {
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current)
    },
    [],
  )

  useEffect(() => {
    // The edit draft follows a root switch made elsewhere.
    if (!editingRoot) setRootDraft(root)
  }, [editingRoot, root])

  const renamingPath = renameDraft?.entry.path ?? null
  useEffect(() => {
    if (!renamingPath) return
    const frame = requestAnimationFrame(() => {
      const input = renameInputRef.current
      const draft = renameDraftRef.current
      if (!input || !draft) return
      input.focus()
      const { name } = draft.entry
      const dot = draft.entry.kind === 'file' ? name.lastIndexOf('.') : -1
      input.setSelectionRange(0, dot > 0 ? dot : name.length)
    })
    return () => cancelAnimationFrame(frame)
  }, [renamingPath])

  const creatingHere = createDraft ? `${createDraft.kind}\u0000${createDraft.parentPath}` : null
  useEffect(() => {
    if (!creatingHere) return
    const frame = requestAnimationFrame(() => {
      const input = createInputRef.current
      if (!input || document.activeElement === input) return
      input.focus()
      input.setSelectionRange(input.value.length, input.value.length)
    })
    return () => cancelAnimationFrame(frame)
    // A newly expanded folder may finish loading after the draft was set;
    // focus the inline input as soon as its row actually mounts.
  }, [creatingHere, children])

  // Reveal and focus a newly created/renamed/moved/copied entry after refresh.
  useEffect(() => {
    const targetPath = selectedEntry?.path
    if (!targetPath) return
    const frame = requestAnimationFrame(() => {
      const tree = treeRef.current
      if (!tree) return
      const rows = Array.from(tree.querySelectorAll<HTMLElement>('[data-entry-path]'))
      const target = rows.find((row) => row.dataset.entryPath === targetPath)
      if (!target) return
      if (pendingFocusRef.current === targetPath) {
        pendingFocusRef.current = null
        target.focus({ preventScroll: true })
        target.scrollIntoView({ block: 'nearest' })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [selectedEntry?.path, children])

  const beginOperation = (kind: OperationKind): boolean => {
    if (busyRef.current) return false
    busyRef.current = true
    setBusyOperation(kind)
    setOperationError(null)
    return true
  }

  const endOperation = (): void => {
    busyRef.current = false
    setBusyOperation(null)
  }

  const askDecision = useCallback((request: DecisionRequest): Promise<boolean> => (
    new Promise((resolve) => {
      decisionResolveRef.current?.(false)
      decisionResolveRef.current = resolve
      setDecision(request)
    })
  ), [])

  const settleDecision = useCallback((accepted: boolean): void => {
    const resolve = decisionResolveRef.current
    decisionResolveRef.current = null
    setDecision(null)
    resolve?.(accepted)
  }, [])

  const focusRenameInput = (selectAll = false): void => {
    requestAnimationFrame(() => {
      const input = renameInputRef.current
      if (!input) return
      input.focus()
      if (selectAll) input.select()
      else input.setSelectionRange(input.value.length, input.value.length)
    })
  }

  const focusCreateInput = (): void => {
    requestAnimationFrame(() => {
      const input = createInputRef.current
      if (!input) return
      input.focus()
      input.setSelectionRange(input.value.length, input.value.length)
    })
  }

  const entryFromResult = (result: Extract<FileOperationResult, { status: 'done' }>): FileEntry | null => {
    if (result.kind === 'removed') return null
    const name = baseName(result.path)
    return { name, path: result.path, kind: result.kind, hidden: name.startsWith('.') }
  }

  const adoptCompletedEntry = (entry: FileEntry): void => {
    setSelectedEntry(entry)
    pendingFocusRef.current = entry.path
    if (entry.hidden && !showHidden) {
      dispatch({ type: 'setFilesShowHidden', paneId, showHidden: true })
    }
  }

  const remapLocalExpansion = (from: string, to: string): void => {
    const next: Record<string, boolean> = {}
    for (const [path, open] of Object.entries(expandedRef.current)) {
      if (open) next[remapOnePath(path, from, to)] = true
    }
    expandedRef.current = next
    setExpanded(next)
  }

  const displayDirectoryPath = (path: string): string => path === canonicalRoot ? root : path

  const ensureDirectoryExpanded = (path: string): void => {
    path = displayDirectoryPath(path)
    if (path === root) return
    const next = { ...expandedRef.current, [path]: true }
    expandedRef.current = next
    setExpanded(next)
    dispatch({
      type: 'updatePaneUi',
      paneId,
      patch: {
        filesExpandedPaths: Object.keys(next)
          .filter((candidate) => next[candidate])
          .sort(),
      },
    })
    if (children[path] === undefined) void loadDir(path)
  }

  const finishMovedEntry = (result: Extract<FileOperationResult, { status: 'done' }>): void => {
    if (result.previousPath && result.previousPath !== result.path) {
      dispatch({
        type: 'applyFileMutation',
        moved: [{ from: result.previousPath, to: result.path }],
      })
      remapLocalExpansion(result.previousPath, result.path)
      remapFileTreeClipboard(result.previousPath, result.path)
    }
    const entry = entryFromResult(result)
    if (entry) adoptCompletedEntry(entry)
  }

  const toggleDirectory = async (entry: FileEntry) => {
    const open = !!expanded[entry.path]
    const next = { ...expanded, [entry.path]: !open }
    expandedRef.current = next
    setExpanded(next)
    dispatch({
      type: 'updatePaneUi',
      paneId,
      patch: {
        filesExpandedPaths: Object.keys(next)
          .filter((path) => next[path])
          .sort(),
      },
    })
    if (!open && children[entry.path] === undefined && !loading[entry.path]) {
      await loadDir(entry.path)
    }
  }

  const openFile = async (entry: FileEntry, action: 'preview' | 'source' = 'preview') => {
    setPreviewError(null)
    if (isHtmlPath(entry.path)) {
      if (action === 'source') {
        dispatch({ type: 'openFileSource', fromPaneId: paneId, path: entry.path })
        return
      }
      try {
        await controller.flushDirtyDocument(entry.path)
        requestHtmlPreviewRefresh(entry.path)
        dispatch({ type: 'openFileSmart', fromPaneId: paneId, path: entry.path })
      } catch (error) {
        setPreviewError(`无法保存 HTML 后预览：${messageOf(error)}`)
      }
      return
    }
    dispatch({ type: 'openFileSmart', fromPaneId: paneId, path: entry.path })
  }

  const switchRoot = async () => {
    if (rootBusy || !app || app.kind !== 'files') return
    const candidate = resolveUserPath(rootDraft, home, root)
    if (!candidate) {
      setRootError('请输入绝对路径、~/ 开头的路径，或相对于当前根目录的路径。')
      return
    }
    setRootBusy(true)
    setRootError(null)
    try {
      const info = await workbenchApi.statPath(candidate)
      if (info.kind !== 'directory') throw new Error('这个路径不是目录。')
      await workbenchApi.listDir(info.path)
      dispatch({ type: 'setFilesRoot', paneId, root: info.path })
      setEditingRoot(false)
    } catch (error) {
      setRootError(messageOf(error))
    } finally {
      setRootBusy(false)
    }
  }

  const browseRoot = async () => {
    if (browsing || rootBusy) return
    setBrowsing(true)
    setRootError(null)
    try {
      const selected = await controller.pickDirectory()
      if (selected) setRootDraft(selected)
    } catch (error) {
      setRootError(messageOf(error))
    } finally {
      setBrowsing(false)
    }
  }

  const cancelDrafts = (): void => {
    if (createDraftRef.current) setCreateDraft(null)
    if (renameDraftRef.current) setRenameDraft(null)
  }

  const beginCreate = (kind: FileEntryKind, explicitDirectory?: FileEntry): void => {
    if (busyRef.current) return
    const selected = selectedEntryRef.current
    let parentPath: string
    if (explicitDirectory) parentPath = explicitDirectory.path
    else if (selected?.kind === 'directory') parentPath = selected.path
    else if (selected) parentPath = parentDirectory(selected.path)
    else parentPath = root
    parentPath = displayDirectoryPath(parentPath)
    setEditingRoot(false)
    setRenameDraft(null)
    setOperationError(null)
    ensureDirectoryExpanded(parentPath)
    setCreateDraft({ kind, parentPath, value: '', error: null })
  }

  const submitCreate = async (): Promise<void> => {
    const draft = createDraftRef.current
    if (!draft || busyRef.current) return
    const name = draft.value.trim()
    if (!name) {
      setCreateDraft({ ...draft, value: name, error: '请输入名称。' })
      focusCreateInput()
      return
    }
    if (!beginOperation('create')) return
    try {
      let result = await workbenchApi.createFileEntry(draft.parentPath, name, draft.kind, false)
      if (result.status === 'conflict') {
        setCreateDraft({ ...draft, value: name, error: '这个位置已有同名项目，请换一个名称。' })
        focusCreateInput()
        return
      }
      setCreateDraft(null)
      const entry = entryFromResult(result)
      if (entry) adoptCompletedEntry(entry)
      requestFileTreeRefresh()
    } catch (error) {
      setCreateDraft((current) => current
        ? { ...current, value: name, error: messageOf(error) }
        : current)
      focusCreateInput()
    } finally {
      endOperation()
    }
  }

  const beginRename = (entry: FileEntry): void => {
    if (busyRef.current) return
    setCreateDraft(null)
    setOperationError(null)
    setSelectedEntry(entry)
    setRenameDraft({ entry, value: entry.name, error: null })
  }

  const submitRename = async (): Promise<void> => {
    const draft = renameDraftRef.current
    if (!draft || busyRef.current) return
    const name = draft.value.trim()
    if (!name) {
      setRenameDraft({ ...draft, value: name, error: '名称不能为空。' })
      focusRenameInput()
      return
    }
    if (name === draft.entry.name) {
      setRenameDraft(null)
      pendingFocusRef.current = draft.entry.path
      setSelectedEntry({ ...draft.entry })
      return
    }
    if (!beginOperation('rename')) return
    try {
      let result = await workbenchApi.renameFileEntry(draft.entry.path, name, false)
      if (result.status === 'conflict') {
        const accepted = await askDecision({
          title: '名称重复',
          message: `这个文件夹里已经有一个名为“${result.name}”的项目。`,
          detail: `继续将按当前系统的命名规则，为“${draft.entry.name}”生成一个不冲突的新名称；不会覆盖已有项目。`,
          confirmLabel: '继续重命名',
          cancelLabel: '返回编辑',
        })
        if (!accepted) {
          focusRenameInput(true)
          return
        }
        result = await workbenchApi.renameFileEntry(draft.entry.path, name, true)
      }
      if (result.status !== 'done') throw new Error('重命名没有完成，请重试。')
      setRenameDraft(null)
      if (result.previousPath && result.previousPath !== result.path) {
        dispatch({
          type: 'applyFileMutation',
          moved: [{ from: result.previousPath, to: result.path }],
        })
        remapLocalExpansion(result.previousPath, result.path)
        remapFileTreeClipboard(result.previousPath, result.path)
      }
      const entry = entryFromResult(result)
      if (entry) adoptCompletedEntry(entry)
      requestFileTreeRefresh()
    } catch (error) {
      setRenameDraft((current) => current ? { ...current, value: name, error: messageOf(error) } : current)
      focusRenameInput()
    } finally {
      endOperation()
    }
  }

  /** Ask before a destination collision; confirmation retries with Host naming. */
  const transferEntry = async (
    mode: 'copy' | 'cut',
    sourcePath: string,
    targetDirectory: string,
    autoResolveSameDirectory = false,
  ): Promise<Extract<FileOperationResult, { status: 'done' }> | null> => {
    const operation = mode === 'copy' ? workbenchApi.copyFileEntry : workbenchApi.moveFileEntry
    let resolveConflict = autoResolveSameDirectory && parentDirectory(sourcePath) === targetDirectory
    let result = await operation(sourcePath, targetDirectory, resolveConflict)
    if (result.status === 'conflict') {
      const verb = mode === 'copy' ? '复制' : '移动'
      const accepted = await askDecision({
        title: '目标位置有同名项目',
        message: `目标文件夹里已经有一个名为“${result.name}”的项目。`,
        detail: `继续将按当前系统的命名规则，为${verb}的项目生成一个不冲突的新名称；不会覆盖已有项目。`,
        confirmLabel: `继续${verb}`,
        cancelLabel: '取消',
      })
      if (!accepted) return null
      resolveConflict = true
      result = await operation(sourcePath, targetDirectory, resolveConflict)
    }
    if (result.status !== 'done') throw new Error(`${mode === 'copy' ? '复制' : '移动'}没有完成，请重试。`)
    if (mode === 'cut') finishMovedEntry(result)
    else {
      const entry = entryFromResult(result)
      if (entry) adoptCompletedEntry(entry)
    }
    return result
  }

  const pasteInto = async (targetDirectory: string): Promise<void> => {
    const clip = getFileTreeClipboard()
    if (!clip || !beginOperation('paste')) return
    try {
      for (const sourcePath of clip.paths) {
        const result = await transferEntry(clip.mode, sourcePath, targetDirectory, clip.mode === 'copy')
        if (!result) return
      }
      if (clip.mode === 'cut') consumeCutClipboard()
      ensureDirectoryExpanded(targetDirectory)
      requestFileTreeRefresh()
    } catch (error) {
      setOperationError(messageOf(error))
    } finally {
      endOperation()
    }
  }

  const moveEntryTo = async (sourcePath: string, targetDirectory: string): Promise<void> => {
    const pendingCut = getFileTreeClipboard()
    const clearsCut = pendingCut?.mode === 'cut' && pendingCut.paths.includes(sourcePath)
    if (!beginOperation('move')) return
    try {
      const result = await transferEntry('cut', sourcePath, targetDirectory)
      if (!result) return
      if (clearsCut) consumeCutClipboard()
      ensureDirectoryExpanded(targetDirectory)
      requestFileTreeRefresh()
    } catch (error) {
      setOperationError(messageOf(error))
    } finally {
      endOperation()
    }
  }

  const deleteEntry = async (entry: FileEntry): Promise<void> => {
    if (busyRef.current) return
    let openViews = 0
    const live = controller.getSnapshot().state
    if (live) {
      for (const candidate of Object.values(live.apps)) {
        if ((candidate.kind === 'editor' || candidate.kind === 'image' || candidate.kind === 'document')
          && candidate.filePath && pathIsWithin(candidate.filePath, entry.path)) {
          openViews++
        }
        if (candidate.kind === 'browser' && candidate.htmlPath
          && pathIsWithin(candidate.htmlPath, entry.path)) {
          openViews++
        }
      }
    }
    const accepted = await askDecision({
      title: '移到废纸篓',
      message: `确定要把${entry.kind === 'directory' ? '文件夹' : '文件'}“${entry.name}”${entry.kind === 'directory' ? '及其中的全部内容' : ''}移到系统废纸篓吗？`,
      detail: openViews > 0
        ? `同时会关闭 ${openViews} 个正在显示该项目的窗口；未保存的更改不会保留。`
        : '项目会进入系统废纸篓，而不是被永久删除。',
      confirmLabel: '移到废纸篓',
      cancelLabel: '取消',
      tone: 'danger',
    })
    if (!accepted || !beginOperation('delete')) return
    try {
      const result = await workbenchApi.deleteFileEntry(entry.path)
      if (result.status !== 'done') throw new Error('删除没有完成，请重试。')
      dispatch({ type: 'applyFileMutation', removed: [entry.path] })
      if (selectedEntryRef.current && pathIsWithin(selectedEntryRef.current.path, entry.path)) {
        setSelectedEntry(null)
        pendingFocusRef.current = null
      }
      const nextExpanded: Record<string, boolean> = {}
      for (const [path, open] of Object.entries(expandedRef.current)) {
        if (open && !pathIsWithin(path, entry.path)) nextExpanded[path] = true
      }
      expandedRef.current = nextExpanded
      setExpanded(nextExpanded)
      const currentClipboard = getFileTreeClipboard()
      if (currentClipboard?.paths.some((path) => pathIsWithin(path, entry.path))) {
        clearFileTreeClipboard()
      }
      if (renameDraftRef.current && pathIsWithin(renameDraftRef.current.entry.path, entry.path)) {
        setRenameDraft(null)
      }
      requestFileTreeRefresh()
    } catch (error) {
      setOperationError(messageOf(error))
    } finally {
      endOperation()
    }
  }

  const startDragging = (event: ReactDragEvent, entry: FileEntry): void => {
    if (busyRef.current || renameDraftRef.current?.entry.path === entry.path) {
      event.preventDefault()
      return
    }
    activeFileDragPath = entry.path
    setDraggingPath(entry.path)
    setDropTargetPath(null)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(FILE_DRAG_MIME, entry.path)
  }

  const finishDragging = (): void => {
    activeFileDragPath = null
    setDraggingPath(null)
    setDropTargetPath(null)
  }

  const dragOverDirectory = (event: ReactDragEvent, entry: FileEntry): void => {
    if (!activeFileDragPath) return
    event.stopPropagation()
    if (busyRef.current || entry.kind !== 'directory' || !canMoveInto(activeFileDragPath, entry.path)) {
      return
    }
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    if (dropTargetPath !== entry.path) setDropTargetPath(entry.path)
  }

  const dragLeaveEntry = (event: ReactDragEvent, path: string): void => {
    const next = event.relatedTarget
    if (next instanceof Node && event.currentTarget.contains(next)) return
    if (dropTargetPath === path) setDropTargetPath(null)
  }

  const dropOnDirectory = (event: ReactDragEvent, entry: FileEntry): void => {
    if (!activeFileDragPath) return
    event.preventDefault()
    event.stopPropagation()
    const sourcePath = activeFileDragPath
    finishDragging()
    if (entry.kind !== 'directory' || !canMoveInto(sourcePath, entry.path)) return
    void moveEntryTo(sourcePath, entry.path)
  }

  const dragOverRoot = (event: ReactDragEvent): void => {
    if (!activeFileDragPath) return
    event.preventDefault()
    event.stopPropagation()
    if (busyRef.current || !canMoveInto(activeFileDragPath, canonicalRoot)) {
      if (dropTargetPath === root) setDropTargetPath(null)
      return
    }
    event.dataTransfer.dropEffect = 'move'
    if (dropTargetPath !== root) setDropTargetPath(root)
  }

  const dragLeaveRoot = (event: ReactDragEvent): void => {
    const next = event.relatedTarget
    if (next instanceof Node && event.currentTarget.contains(next)) return
    if (dropTargetPath === root) setDropTargetPath(null)
  }

  const dropOnRoot = (event: ReactDragEvent): void => {
    if (!activeFileDragPath) return
    event.preventDefault()
    event.stopPropagation()
    const sourcePath = activeFileDragPath
    finishDragging()
    if (!canMoveInto(sourcePath, canonicalRoot)) return
    void moveEntryTo(sourcePath, canonicalRoot)
  }

  const copyOrCut = (mode: 'copy' | 'cut', entry: FileEntry): void => {
    setSelectedEntry(entry)
    setOperationError(null)
    setFileTreeClipboard(mode, [entry.path])
  }

  const onFilesKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement
    // Dialogs and menus render inside this pane. Their backdrop/key handling
    // owns Escape/Enter/Delete; never let tree shortcuts fire behind them.
    if (target.closest('.aws-dialog-layer, .aws-menu-layer')) return
    if (target.closest('input, textarea, select, [contenteditable="true"]')) return
    if (busyRef.current) return
    const modifier = event.metaKey || event.ctrlKey
    if (modifier && !event.altKey) {
      const key = event.key.toLowerCase()
      if (key === 'c' || key === 'x') {
        const entry = selectedEntryRef.current
        if (!entry) return
        event.preventDefault()
        event.stopPropagation()
        copyOrCut(key === 'c' ? 'copy' : 'cut', entry)
        return
      }
      if (key === 'v') {
        event.preventDefault()
        event.stopPropagation()
        const selected = selectedEntryRef.current
        const destination = selected
          ? (selected.kind === 'directory' ? selected.path : parentDirectory(selected.path))
          : canonicalRoot
        void pasteInto(destination)
      }
      return
    }
    if (event.key === 'F2') {
      const entry = selectedEntryRef.current
      if (!entry) return
      event.preventDefault()
      event.stopPropagation()
      beginRename(entry)
      return
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      const entry = selectedEntryRef.current
      if (!entry) return
      event.preventDefault()
      event.stopPropagation()
      void deleteEntry(entry)
    }
  }

  const renderCreateRow = (depth: number): ReactNode => {
    const draft = createDraft!
    const Icon = draft.kind === 'directory' ? FolderPlus : FilePlus2
    return (
      <div
        className="tree-row tree-inline-row is-creating"
        style={{ paddingLeft: 7 + depth * 15 }}
        data-testid="files-create-row"
        onDragOver={(event) => event.stopPropagation()}
      >
        <span className="tree-chevron" aria-hidden="true" />
        <Icon
          size={14}
          strokeWidth={1.65}
          aria-hidden="true"
          className={draft.kind === 'directory' ? 'tree-icon directory' : 'tree-icon file'}
        />
        <input
          ref={createInputRef}
          className="tree-inline-input"
          value={draft.value}
          readOnly={busyOperation === 'create'}
          spellCheck={false}
          autoComplete="off"
          aria-label={draft.kind === 'directory' ? '新文件夹名称' : '新文件名称'}
          aria-invalid={draft.error ? true : undefined}
          placeholder={draft.kind === 'directory' ? '文件夹名称' : '文件名，例如 notes.md'}
          data-testid="files-create-input"
          onChange={(event) => {
            const value = event.target.value
            setCreateDraft((current) => current ? { ...current, value, error: null } : current)
          }}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Enter') {
              event.preventDefault()
              void submitCreate()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              setCreateDraft(null)
            }
          }}
        />
        {busyOperation === 'create' && <LoaderCircle size={12} className="spin tree-loading" aria-hidden="true" />}
      </div>
    )
  }

  const renderLevel = (path: string, depth: number): ReactNode => {
    if (loading[path] && children[path] === undefined) {
      return (
        <div className="tree-note" style={{ paddingLeft: 12 + depth * 15 }}>
          <LoaderCircle size={12} className="spin" aria-hidden="true" /> 正在读取…
        </div>
      )
    }
    if (errors[path]) {
      return (
        <div className="tree-note tree-error" style={{ paddingLeft: 12 + depth * 15 }}>
          <AlertTriangle size={12} aria-hidden="true" />
          <span title={errors[path]}>{errors[path]}</span>
        </div>
      )
    }
    const allEntries = children[path] ?? []
    const entries = showHidden ? allEntries : allEntries.filter((entry) => !entry.hidden)
    const draftHere = createDraft?.parentPath === path
    if (entries.length === 0 && !draftHere) {
      return (
        <div className="tree-note" style={{ paddingLeft: 12 + depth * 15 }}>
          {allEntries.length > 0 ? '没有可显示的项目' : '空目录'}
        </div>
      )
    }
    return (
      <>
        {draftHere && renderCreateRow(depth)}
        {entries.map((entry) => {
          const isDirectory = entry.kind === 'directory'
          const open = isDirectory && !!expanded[entry.path]
          const editing = renamingPath === entry.path
          const selected = selectedEntry?.path === entry.path
          const cut = clipboard?.mode === 'cut' && clipboard.paths.includes(entry.path)
          const dragging = draggingPath === entry.path
          const dropTarget = dropTargetPath === entry.path
          const FileIcon = isDirectory ? (open ? FolderOpen : Folder) : iconForFile(entry.name)
          const rowClass = `tree-row ${isDirectory ? 'is-directory' : 'is-file'} ${
            entry.hidden ? 'is-hidden-entry' : ''
          } ${selected ? 'is-selected' : ''} ${cut ? 'is-cut' : ''} ${
            dragging ? 'is-dragging' : ''
          } ${dropTarget ? 'is-drop-target' : ''}`
          const style = { paddingLeft: 7 + depth * 15 }
          return (
            <div
              key={entry.path}
              role="none"
              onDragOver={(event) => dragOverDirectory(event, entry)}
              onDragLeave={(event) => dragLeaveEntry(event, entry.path)}
              onDrop={(event) => dropOnDirectory(event, entry)}
            >
              {editing ? (
                <div
                  role="treeitem"
                  aria-expanded={isDirectory ? open : undefined}
                  aria-level={depth + 1}
                  aria-selected="true"
                  className={`${rowClass} is-renaming`}
                  style={style}
                  data-entry-path={entry.path}
                  data-testid={`tree-entry-${entry.kind}-${entry.path}`}
                >
                  <span className="tree-chevron" aria-hidden="true">
                    {isDirectory ? open ? <ChevronDown size={13} /> : <ChevronRight size={13} /> : null}
                  </span>
                  <FileIcon
                    size={14}
                    strokeWidth={1.65}
                    aria-hidden="true"
                    className={isDirectory ? 'tree-icon directory' : 'tree-icon file'}
                  />
                  <input
                    ref={renameInputRef}
                    className="tree-inline-input"
                    value={renameDraft?.value ?? ''}
                    readOnly={busyOperation === 'rename'}
                    spellCheck={false}
                    autoComplete="off"
                    aria-label={`重命名 ${entry.name}`}
                    aria-invalid={renameDraft?.error ? true : undefined}
                    data-testid="tree-rename-input"
                    onChange={(event) => {
                      const value = event.target.value
                      setRenameDraft((current) => current ? { ...current, value, error: null } : current)
                    }}
                    onKeyDown={(event) => {
                      event.stopPropagation()
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        void submitRename()
                      } else if (event.key === 'Escape') {
                        event.preventDefault()
                        setRenameDraft(null)
                        pendingFocusRef.current = entry.path
                        setSelectedEntry({ ...entry })
                      }
                    }}
                  />
                  {busyOperation === 'rename' && (
                    <LoaderCircle size={12} className="spin tree-loading" aria-hidden="true" />
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  role="treeitem"
                  aria-expanded={isDirectory ? open : undefined}
                  aria-level={depth + 1}
                  aria-selected={selected}
                  className={rowClass}
                  style={style}
                  tabIndex={0}
                  title={entry.path}
                  draggable={busyOperation === null}
                  data-entry-path={entry.path}
                  data-testid={`tree-entry-${entry.kind}-${entry.path}`}
                  onClick={() => {
                    cancelDrafts()
                    setOperationError(null)
                    setSelectedEntry(entry)
                    if (isDirectory) void toggleDirectory(entry)
                    else void openFile(entry)
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    cancelDrafts()
                    setSelectedEntry(entry)
                    setMenu({ x: event.clientX, y: event.clientY, entry })
                  }}
                  onDragStart={(event) => startDragging(event, entry)}
                  onDragEnd={finishDragging}
                >
                  <span className="tree-chevron" aria-hidden="true">
                    {isDirectory ? open ? <ChevronDown size={13} /> : <ChevronRight size={13} /> : null}
                  </span>
                  <FileIcon
                    size={14}
                    strokeWidth={1.65}
                    aria-hidden="true"
                    className={isDirectory ? 'tree-icon directory' : 'tree-icon file'}
                  />
                  <span className="tree-name">{entry.name}</span>
                  {isDirectory && loading[entry.path] && (
                    <LoaderCircle size={11} className="spin tree-loading" aria-hidden="true" />
                  )}
                </button>
              )}
              {editing && renameDraft?.error && (
                <div
                  className="tree-inline-error"
                  role="alert"
                  style={{ paddingLeft: 25 + depth * 15 }}
                  data-testid="tree-rename-error"
                >
                  <AlertTriangle size={11} aria-hidden="true" />
                  <span>{renameDraft.error}</span>
                </div>
              )}
              {isDirectory && open && renderLevel(entry.path, depth + 1)}
            </div>
          )
        })}
      </>
    )
  }

  const menuItems: ContextMenuItem[] = []
  if (menu) {
    const entry = menu.entry
    if (!entry) {
      menuItems.push(
        {
          id: 'new-file',
          label: '新建文件…',
          icon: FilePlus2,
          disabled: busyOperation !== null,
          onSelect: () => beginCreate('file'),
        },
        {
          id: 'new-folder',
          label: '新建文件夹…',
          icon: FolderPlus,
          disabled: busyOperation !== null,
          onSelect: () => beginCreate('directory'),
        },
        {
          id: 'paste',
          label: '粘贴',
          icon: ClipboardPaste,
          disabled: clipboard === null || busyOperation !== null,
          separatorBefore: true,
          onSelect: () => void pasteInto(canonicalRoot),
        },
        {
          id: 'hidden',
          label: '显示隐藏文件',
          checked: showHidden,
          separatorBefore: true,
          onSelect: () => dispatch({
            type: 'setFilesShowHidden',
            paneId,
            showHidden: !showHidden,
          }),
        },
      )
    } else {
      let hasEarlier = false
      if (entry.kind === 'file' && isHtmlPath(entry.path)) {
        menuItems.push(
          {
            id: 'html-preview',
            label: '浏览器预览',
            icon: Globe2,
            onSelect: () => void openFile(entry, 'preview'),
          },
          {
            id: 'html-source',
            label: '编辑源码',
            icon: FileCode2,
            onSelect: () => void openFile(entry, 'source'),
          },
        )
        hasEarlier = true
      }
      if (entry.kind === 'directory') {
        menuItems.push(
          {
            id: 'new-file',
            label: '新建文件…',
            icon: FilePlus2,
            separatorBefore: hasEarlier,
            disabled: busyOperation !== null,
            onSelect: () => beginCreate('file', entry),
          },
          {
            id: 'new-folder',
            label: '新建文件夹…',
            icon: FolderPlus,
            disabled: busyOperation !== null,
            onSelect: () => beginCreate('directory', entry),
          },
        )
        hasEarlier = true
      }
      menuItems.push(
        {
          id: 'cut',
          label: '剪切',
          icon: Scissors,
          separatorBefore: hasEarlier,
          disabled: busyOperation !== null,
          onSelect: () => copyOrCut('cut', entry),
        },
        {
          id: 'copy',
          label: '复制',
          icon: Copy,
          disabled: busyOperation !== null,
          onSelect: () => copyOrCut('copy', entry),
        },
      )
      if (entry.kind === 'directory') {
        menuItems.push({
          id: 'paste',
          label: '粘贴',
          icon: ClipboardPaste,
          disabled: clipboard === null || busyOperation !== null,
          onSelect: () => {
            setSelectedEntry(entry)
            void pasteInto(entry.path)
          },
        })
      }
      menuItems.push(
        {
          id: 'move-to',
          label: '移动到…',
          icon: FolderInput,
          separatorBefore: true,
          disabled: busyOperation !== null,
          onSelect: () => setMoveDialog(entry),
        },
        {
          id: 'rename',
          label: '重命名…',
          icon: Pencil,
          disabled: busyOperation !== null,
          onSelect: () => beginRename(entry),
        },
        {
          id: 'delete',
          label: '删除',
          icon: Trash2,
          danger: true,
          disabled: busyOperation !== null,
          onSelect: () => void deleteEntry(entry),
        },
      )
    }
  }

  return (
    <div
      className={`files-pane ${busyOperation ? 'is-operating' : ''}`}
      data-testid="files-pane"
      onKeyDown={onFilesKeyDown}
    >
      <div className="files-toolbar">
        <button
          className={`files-root files-root-button ${dropTargetPath === root ? 'is-drop-target' : ''}`}
          type="button"
          title={`${root}\n单击切换根目录`}
          aria-label={`当前根目录：${root}。单击切换根目录`}
          data-testid="files-root-button"
          onClick={() => {
            if (activeFileDragPath) return
            setRootDraft(root)
            setRootError(null)
            setEditingRoot(true)
          }}
          onDragOver={dragOverRoot}
          onDragLeave={dragLeaveRoot}
          onDrop={dropOnRoot}
        >
          <FolderOpen size={14} strokeWidth={1.7} aria-hidden="true" />
          <span>{formatHomePath(root, home, 38)}</span>
        </button>
        <div className="files-toolbar-actions">
          <button
            className="icon-button small-icon-button files-action-button"
            type="button"
            aria-label="新建文件"
            title="新建文件"
            disabled={busyOperation !== null}
            data-testid="files-new-file"
            onClick={() => beginCreate('file')}
          >
            <FilePlus2 size={14} />
          </button>
          <button
            className="icon-button small-icon-button files-action-button"
            type="button"
            aria-label="新建文件夹"
            title="新建文件夹"
            disabled={busyOperation !== null}
            data-testid="files-new-folder"
            onClick={() => beginCreate('directory')}
          >
            <FolderPlus size={14} />
          </button>
          <button
            className="icon-button small-icon-button files-action-button"
            type="button"
            aria-label="刷新文件目录"
            title="刷新目录"
            disabled={busyOperation !== null}
            data-testid="files-refresh"
            onClick={() => {
              setOperationError(null)
              requestFileTreeRefresh()
            }}
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      {editingRoot && (
        <form
          className="files-root-editor"
          aria-label="切换文件目录根路径"
          onSubmit={(event) => {
            event.preventDefault()
            void switchRoot()
          }}
        >
          <div className="files-root-editor-row">
            <input
              className="aws-text-input files-root-input"
              value={rootDraft}
              autoFocus
              spellCheck={false}
              aria-label="新的根目录路径"
              placeholder="~/data 或 /绝对路径"
              data-testid="files-root-input"
              onChange={(event) => {
                setRootDraft(event.target.value)
                setRootError(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  setEditingRoot(false)
                  setRootError(null)
                }
              }}
            />
            <button
              className="icon-button small-icon-button"
              type="button"
              title="选择文件夹"
              aria-label="浏览并选择根目录"
              onClick={() => void browseRoot()}
              disabled={browsing || rootBusy}
            >
              <FolderOpen size={13} aria-hidden="true" />
            </button>
            <button
              className="files-root-apply"
              type="submit"
              disabled={rootBusy || browsing}
              data-testid="files-root-submit"
            >
              {rootBusy ? <LoaderCircle size={12} className="spin" aria-hidden="true" /> : null}
              切换
            </button>
            <button
              className="icon-button small-icon-button"
              type="button"
              title="取消"
              aria-label="取消切换根目录"
              onClick={() => {
                setEditingRoot(false)
                setRootError(null)
              }}
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
          {rootError && (
            <div className="files-root-error" role="alert">
              <AlertTriangle size={12} aria-hidden="true" />
              <span>{rootError}</span>
            </div>
          )}
        </form>
      )}

      {root ? (
        <>
          <div
            className={`files-tree ${dropTargetPath === root ? 'is-root-drop-target' : ''}`}
            role="tree"
            aria-label="文件目录"
            data-testid="files-tree"
            ref={treeRef}
            onKeyDown={(event) => {
              if (event.target === event.currentTarget && event.key === 'Escape'
                && getFileTreeClipboard()?.mode === 'cut') {
                event.preventDefault()
                clearFileTreeClipboard()
              }
            }}
            onDragOver={dragOverRoot}
            onDragLeave={dragLeaveRoot}
            onDrop={dropOnRoot}
            onScroll={(event) => {
              const value = Math.max(0, Math.round(event.currentTarget.scrollTop))
              scrollValueRef.current = value
              if (!scrollRestoredRef.current) return
              if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current)
              scrollTimerRef.current = setTimeout(() => {
                dispatch({
                  type: 'updatePaneUi',
                  paneId,
                  patch: { filesScrollTop: value },
                })
              }, 160)
            }}
            onContextMenu={(event) => {
              event.preventDefault()
              event.stopPropagation()
              cancelDrafts()
              setSelectedEntry(null)
              setMenu({ x: event.clientX, y: event.clientY })
            }}
          >
            {renderLevel(root, 0)}
          </div>
          {createDraft?.error && (
            <div className="tree-inline-error files-create-error" role="alert" data-testid="files-create-error">
              <AlertTriangle size={11} aria-hidden="true" />
              <span>{createDraft.error}</span>
            </div>
          )}
          {operationError && (
            <div className="files-operation-error" role="alert" data-testid="files-operation-error">
              <AlertTriangle size={12} aria-hidden="true" />
              <span>{operationError}</span>
              <button
                type="button"
                aria-label="关闭文件操作错误"
                title="关闭"
                onClick={() => setOperationError(null)}
              >
                <X size={11} />
              </button>
            </div>
          )}
          {previewError && (
            <div className="files-preview-error" role="alert">
              <AlertTriangle size={12} aria-hidden="true" />
              <span>{previewError}</span>
            </div>
          )}
          <div className="files-footer">
            <File size={11} aria-hidden="true" />
            <span>单击打开 · 右键管理 · 拖动移动</span>
          </div>
        </>
      ) : (
        <div className="placeholder-panel compact">
          <Folder size={22} strokeWidth={1.4} />
          <p>还没有选择根目录。</p>
        </div>
      )}

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label="文件列表菜单"
          onClose={() => setMenu(null)}
          items={menuItems}
        />
      )}

      {decision && (
        <FileOperationDialog
          {...decision}
          onCancel={() => settleDecision(false)}
          onConfirm={() => settleDecision(true)}
        />
      )}

      {moveDialog && (
        <MoveDestinationDialog
          root={canonicalRoot}
          sourcePath={moveDialog.path}
          sourceKind={moveDialog.kind}
          showHidden={showHidden}
          onCancel={() => setMoveDialog(null)}
          onConfirm={(targetDirectory) => {
            const source = moveDialog.path
            setMoveDialog(null)
            void moveEntryTo(source, targetDirectory)
          }}
        />
      )}
    </div>
  )
})
