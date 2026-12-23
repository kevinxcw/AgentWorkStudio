import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUp,
  ChevronRight,
  Folder,
  FolderOpen,
  LoaderCircle,
  MoveRight,
  X,
} from 'lucide-react'
import type { FileEntry } from '../../../shared/types'
import { parentDirectory } from '../../../shared/paths'
import { errorMessage, workbenchApi } from '../../api'
import { baseName } from '../state/workbench'

export interface MoveDestinationDialogProps {
  /** The current Files window root; navigation stays inside it. */
  root: string
  sourcePath: string
  sourceKind: FileEntry['kind']
  showHidden: boolean
  onCancel: () => void
  onConfirm: (targetDirectory: string) => void
}

/**
 * Keyboard-friendly folder navigator for the context-menu "移动到…" action.
 * Clicking a folder enters it; the confirm button moves into the folder shown
 * in the address strip. The moved directory itself is never offered.
 */
export function MoveDestinationDialog({
  root,
  sourcePath,
  sourceKind,
  showHidden,
  onCancel,
  onConfirm,
}: MoveDestinationDialogProps) {
  const sourceParent = parentDirectory(sourcePath)
  const [current, setCurrent] = useState(sourceParent)
  const [entries, setEntries] = useState<FileEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const dialogRef = useRef<HTMLElement>(null)
  const generationRef = useRef(0)

  useEffect(() => {
    dialogRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onCancel])

  useEffect(() => {
    const generation = ++generationRef.current
    setLoading(true)
    setError(null)
    void workbenchApi.listDir(current)
      .then((next) => {
        if (generation !== generationRef.current) return
        setEntries(next.filter((entry) => entry.kind === 'directory'))
      })
      .catch((reason: unknown) => {
        if (generation !== generationRef.current) return
        setEntries([])
        setError(errorMessage(reason))
      })
      .finally(() => {
        if (generation === generationRef.current) setLoading(false)
      })
    return () => {
      generationRef.current++
    }
  }, [current, reload])

  const parent = parentDirectory(current)
  const canGoUp = current !== root && parent !== current
    && (root === '/' || current === root || current.startsWith(`${root}/`))
  const visible = entries.filter((entry) => {
    if (!showHidden && entry.hidden) return false
    if (sourceKind === 'directory'
      && (entry.path === sourcePath || entry.path.startsWith(`${sourcePath}/`))) return false
    return true
  })
  const currentIsSourceParent = current === sourceParent
  const name = baseName(sourcePath)

  return (
    <div
      className="aws-dialog-layer file-destination-layer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <section
        ref={dialogRef}
        className="aws-dialog file-destination-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="aws-file-move-title"
        tabIndex={-1}
        data-testid="file-move-dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="aws-dialog-header">
          <div>
            <h2 id="aws-file-move-title">移动「{name}」</h2>
            <p>选择目标文件夹。只移动当前这一个项目，不会覆盖已有内容。</p>
          </div>
          <button
            type="button"
            className="aws-dialog-close"
            aria-label="关闭移动对话框"
            title="取消"
            onClick={onCancel}
          >
            <X size={14} />
          </button>
        </header>
        <div className="file-destination-body">
          <div className="file-destination-location">
            <button
              type="button"
              className="file-destination-up"
              aria-label="上一级文件夹"
              title={canGoUp ? '上一级' : '已在当前目录树的顶层'}
              disabled={!canGoUp}
              onClick={() => {
                if (canGoUp) setCurrent(parent)
              }}
              data-testid="file-move-up"
            >
              <ArrowUp size={14} />
            </button>
            <div className="file-destination-path" title={current} data-testid="file-move-path">
              <FolderOpen size={14} aria-hidden="true" />
              <span>{current}</span>
            </div>
          </div>
          <div className="file-destination-list" role="list" aria-label="目标位置中的文件夹">
            {loading && (
              <div className="file-destination-note">
                <LoaderCircle size={14} className="spin" aria-hidden="true" /> 正在读取文件夹…
              </div>
            )}
            {error && (
              <div className="file-destination-note is-error" role="alert">
                <AlertTriangle size={14} aria-hidden="true" />
                <span>{error}</span>
                <button
                  type="button"
                  className="file-destination-retry"
                  onClick={() => setReload((value) => value + 1)}
                >
                  重试
                </button>
              </div>
            )}
            {!loading && !error && visible.length === 0 && (
              <div className="file-destination-note">这里没有可进入的子文件夹。</div>
            )}
            {!loading && !error && visible.map((entry) => (
              <button
                key={entry.path}
                type="button"
                role="listitem"
                className="file-destination-row"
                title={`进入 ${entry.path}`}
                onClick={() => setCurrent(entry.path)}
                data-testid="file-move-directory"
                data-destination-path={entry.path}
              >
                <Folder size={15} strokeWidth={1.7} aria-hidden="true" />
                <span>{entry.name}</span>
                <ChevronRight size={13} aria-hidden="true" />
              </button>
            ))}
          </div>
          {currentIsSourceParent && (
            <p className="file-destination-hint">项目已在这个文件夹中；请进入一个目标文件夹。</p>
          )}
        </div>
        <footer className="aws-dialog-footer">
          <button type="button" className="aws-secondary-button" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="aws-primary-button"
            disabled={loading || Boolean(error) || currentIsSourceParent}
            title={currentIsSourceParent ? '请选择另一个目标文件夹' : `移动至 ${current}`}
            onClick={() => onConfirm(current)}
            data-testid="file-move-confirm"
          >
            <MoveRight size={13} aria-hidden="true" /> 移动到这里
          </button>
        </footer>
      </section>
    </div>
  )
}
