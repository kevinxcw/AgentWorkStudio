import { useEffect, useRef, type MouseEvent } from 'react'
import { AlertTriangle, X } from 'lucide-react'

export interface FileOperationDialogProps {
  title: string
  message: string
  detail?: string
  confirmLabel: string
  cancelLabel: string
  tone?: 'default' | 'danger'
  busy?: boolean
  error?: string | null
  onConfirm: () => void
  onCancel: () => void
}

/** Focused modal for file-name conflicts and destructive confirmations. */
export function FileOperationDialog({
  title,
  message,
  detail,
  confirmLabel,
  cancelLabel,
  tone = 'default',
  busy = false,
  error,
  onConfirm,
  onCancel,
}: FileOperationDialogProps) {
  const confirmRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    ;(tone === 'danger' ? dialogRef.current : confirmRef.current)?.focus()
    return () => {
      if (previous?.isConnected) previous.focus()
    }
  }, [tone])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault()
        event.stopImmediatePropagation()
        onCancel()
        return
      }
      if (event.key !== 'Tab') return
      const dialog = dialogRef.current
      if (!dialog) return
      const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
      if (buttons.length === 0) return
      const first = buttons[0]
      const last = buttons[buttons.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [busy, onCancel])

  const stop = (event: MouseEvent) => event.stopPropagation()
  return (
    <div
      className="aws-dialog-layer file-operation-layer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel()
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <section
        ref={dialogRef}
        className={`aws-dialog file-operation-dialog ${tone === 'danger' ? 'is-danger' : ''}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="aws-file-operation-title"
        aria-describedby="aws-file-operation-message"
        tabIndex={-1}
        data-testid="file-operation-dialog"
        onMouseDown={stop}
      >
        <header className="file-operation-header">
          <span className="file-operation-mark" aria-hidden="true">
            <AlertTriangle size={17} strokeWidth={1.8} />
          </span>
          <div>
            <h3 id="aws-file-operation-title">{title}</h3>
            <p id="aws-file-operation-message">{message}</p>
          </div>
          <button
            type="button"
            className="aws-dialog-close"
            aria-label="关闭"
            title="取消"
            disabled={busy}
            onClick={onCancel}
          >
            <X size={14} />
          </button>
        </header>
        {detail && <p className="file-operation-detail">{detail}</p>}
        {error && (
          <div className="aws-dialog-error file-operation-error" role="alert">
            <AlertTriangle size={13} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
        <footer className="aws-dialog-footer file-operation-footer">
          <button
            type="button"
            className="aws-secondary-button"
            disabled={busy}
            onClick={onCancel}
            data-testid="file-dialog-cancel"
          >
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={tone === 'danger' ? 'file-danger-button' : 'aws-primary-button'}
            disabled={busy}
            onClick={onConfirm}
            data-testid="file-dialog-confirm"
          >
            {busy ? '正在处理…' : confirmLabel}
          </button>
        </footer>
      </section>
    </div>
  )
}
