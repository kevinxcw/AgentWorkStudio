import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  File,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  Globe2,
  Image as ImageIcon,
  Presentation,
  LoaderCircle,
  RefreshCw,
  X,
} from 'lucide-react'
import type { FileEntry } from '../../../shared/types'
import { formatHomePath, resolveUserPath } from '../../../shared/paths'
import { isHtmlPath } from '../../../shared/fileKinds'
import { useWorkbench, useWorkbenchState } from '../components/WorkbenchContext'
import { ContextMenu } from '../components/ContextMenu'
import { requestHtmlPreviewRefresh } from '../state/htmlPreviewRefresh'
import { errorMessage, workbenchApi } from '../../api'

function messageOf(error: unknown): string {
  return errorMessage(error)
}

/**
 * Directory listings are derived data, not user intent: keep them in memory
 * across component remounts so a layout resize never flashes an empty tree.
 * The durable expansion paths and scroll offset live in workbench state.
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

export const FilesPane = memo(function FilesPane({ paneId }: { paneId: string }) {
  const { home, dispatch, controller } = useWorkbench()
  const app = useWorkbenchState((state) => {
    const pane = state.panes[paneId]
    return pane ? state.apps[pane.appId] : undefined
  })
  const workspaceRoot = useWorkbenchState((state) => state.workspaceRoot)
  const root = (app?.kind === 'files' ? app.fileRoot : undefined) ?? workspaceRoot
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
  const [editingRoot, setEditingRoot] = useState(false)
  const [rootDraft, setRootDraft] = useState(root)
  const [rootBusy, setRootBusy] = useState(false)
  const [rootError, setRootError] = useState<string | null>(null)
  const [browsing, setBrowsing] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number; entry?: FileEntry } | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)

  const loadDir = useCallback(async (path: string) => {
    setLoading((previous) => ({ ...previous, [path]: true }))
    setErrors((previous) => {
      const next = { ...previous }
      delete next[path]
      return next
    })
    try {
      const entries = await workbenchApi.listDir(path)
      cacheForPane(paneId).set(path, entries)
      setChildren((previous) => ({ ...previous, [path]: entries }))
    } catch (error) {
      setErrors((previous) => ({ ...previous, [path]: messageOf(error) }))
    } finally {
      setLoading((previous) => ({ ...previous, [path]: false }))
    }
  }, [paneId])

  useEffect(() => {
    const cache = cacheForPane(paneId)
    const previousRoot = previousRootRef.current
    const rootChanged = previousRoot !== null && previousRoot !== root
    setPreviewError(null)
    if (rootChanged) cache.clear()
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
    // The edit draft follows a root switch made elsewhere (for example Undo in
    // a future feature); entering edit mode still starts with the current root.
    if (!editingRoot) setRootDraft(root)
  }, [editingRoot, root])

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
    if (entries.length === 0) {
      return (
        <div className="tree-note" style={{ paddingLeft: 12 + depth * 15 }}>
          {allEntries.length > 0 ? '没有可显示的项目' : '空目录'}
        </div>
      )
    }
    return entries.map((entry) => {
      const isDirectory = entry.kind === 'directory'
      const open = isDirectory && !!expanded[entry.path]
      const FileIcon = isDirectory ? (open ? FolderOpen : Folder) : iconForFile(entry.name)
      return (
        <div key={entry.path} role="none">
          <button
            type="button"
            role="treeitem"
            aria-expanded={isDirectory ? open : undefined}
            aria-level={depth + 1}
            className={`tree-row ${isDirectory ? 'is-directory' : 'is-file'} ${entry.hidden ? 'is-hidden-entry' : ''}`}
            style={{ paddingLeft: 7 + depth * 15 }}
            tabIndex={0}
            title={entry.path}
            data-testid={`tree-entry-${entry.kind}-${entry.path}`}
            onClick={() => {
              if (isDirectory) void toggleDirectory(entry)
              else void openFile(entry)
            }}
            onContextMenu={(event) => {
              if (entry.kind !== 'file' || !isHtmlPath(entry.path)) return
              event.preventDefault()
              event.stopPropagation()
              setMenu({ x: event.clientX, y: event.clientY, entry })
            }}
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
          {isDirectory && open && renderLevel(entry.path, depth + 1)}
        </div>
      )
    })
  }

  return (
    <div className="files-pane">
      <div className="files-toolbar">
        <button
          className="files-root files-root-button"
          type="button"
          title={`${root}\n单击切换根目录`}
          aria-label={`当前根目录：${root}。单击切换根目录`}
          data-testid="files-root-button"
          onClick={() => {
            setRootDraft(root)
            setRootError(null)
            setEditingRoot(true)
          }}
        >
          <FolderOpen size={14} strokeWidth={1.7} aria-hidden="true" />
          <span>{formatHomePath(root, home, 38)}</span>
        </button>
        <button
          className="icon-button small-icon-button"
          type="button"
          aria-label="刷新文件目录"
          title="刷新目录"
          onClick={() => setReloadNonce((value) => value + 1)}
        >
          <RefreshCw size={13} />
        </button>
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
            className="files-tree"
            role="tree"
            aria-label="文件目录"
            data-testid="files-tree"
            ref={treeRef}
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
              setMenu({ x: event.clientX, y: event.clientY })
            }}
          >
            {renderLevel(root, 0)}
          </div>
          {previewError && (
            <div className="files-preview-error" role="alert">
              <AlertTriangle size={12} aria-hidden="true" />
              <span>{previewError}</span>
            </div>
          )}
          <div className="files-footer">
            <File size={11} aria-hidden="true" />
            <span>单击 HTML 预览，其他文件在编辑器打开 · 右键更多</span>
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
          items={[
            ...(menu.entry && isHtmlPath(menu.entry.path)
              ? [
                  {
                    id: 'html-preview',
                    label: '浏览器预览',
                    icon: Globe2,
                    onSelect: () => void openFile(menu.entry!, 'preview'),
                  },
                  {
                    id: 'html-source',
                    label: '编辑源码',
                    icon: FileCode2,
                    onSelect: () => void openFile(menu.entry!, 'source'),
                  },
                ]
              : [
                  {
                    id: 'hidden',
                    label: '显示隐藏文件',
                    checked: showHidden,
                    onSelect: () => dispatch({
                      type: 'setFilesShowHidden',
                      paneId,
                      showHidden: !showHidden,
                    }),
                  },
                ]),
          ]}
        />
      )}
    </div>
  )
})
