import { useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  File,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  LoaderCircle,
  RefreshCw,
} from 'lucide-react'
import type { FileEntry } from '../../../shared/types'
import { baseName } from '../state/workbench'
import { useWorkbench } from '../components/WorkbenchContext'
import { errorMessage, workbenchApi } from '../../api'

function messageOf(error: unknown): string {
  return errorMessage(error)
}

function iconForFile(name: string) {
  const lower = name.toLowerCase()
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

export function FilesPane({ paneId }: { paneId: string }) {
  const { state, dispatch } = useWorkbench()
  const root = state.workspaceRoot
  const [children, setChildren] = useState<Record<string, FileEntry[]>>({})
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [loading, setLoading] = useState<Record<string, boolean>>({})
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})
  const [reloadNonce, setReloadNonce] = useState(0)

  const loadDir = useCallback(async (path: string) => {
    setLoading((previous) => ({ ...previous, [path]: true }))
    setErrors((previous) => {
      const next = { ...previous }
      delete next[path]
      return next
    })
    try {
      const entries = await workbenchApi.listDir(path)
      setChildren((previous) => ({ ...previous, [path]: entries }))
    } catch (error) {
      setErrors((previous) => ({ ...previous, [path]: messageOf(error) }))
    } finally {
      setLoading((previous) => ({ ...previous, [path]: false }))
    }
  }, [])

  useEffect(() => {
    setChildren({})
    setExpanded({})
    setLoading({})
    setErrors({})
    if (root) void loadDir('')
  }, [root, reloadNonce, loadDir])

  const toggleDirectory = async (entry: FileEntry) => {
    const open = !!expanded[entry.path]
    setExpanded((previous) => ({ ...previous, [entry.path]: !open }))
    if (!open && children[entry.path] === undefined && !loading[entry.path]) {
      await loadDir(entry.path)
    }
  }

  const openFile = (entry: FileEntry) => {
    dispatch({ type: 'openFileSmart', fromPaneId: paneId, path: entry.path })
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
    const entries = children[path] ?? []
    if (entries.length === 0) {
      return (
        <div className="tree-note" style={{ paddingLeft: 12 + depth * 15 }}>
          空目录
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
              else openFile(entry)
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
        <div className="files-root" title={root ?? ''}>
          <FolderOpen size={14} strokeWidth={1.7} aria-hidden="true" />
          <span>{root ? baseName(root) : '未选择工作区'}</span>
        </div>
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
      {root ? (
        <div className="files-tree" role="tree" aria-label="工作区文件目录" data-testid="files-tree">
          {renderLevel('', 0)}
        </div>
      ) : (
        <div className="placeholder-panel compact">
          <Folder size={22} strokeWidth={1.4} />
          <p>还没有选择工作区目录。</p>
        </div>
      )}
      <div className="files-footer">
        <File size={11} aria-hidden="true" />
        <span>单击文件在编辑器中打开</span>
      </div>
    </div>
  )
}
