import { useState } from 'react'
import { ExternalLink, LoaderCircle } from 'lucide-react'
import { errorMessage, workbenchApi } from '../../api'

/**
 * Hands the local file to the operating system's default application. The
 * workbench never edits or proxies the document through another application.
 */
export function DefaultAppButton({
  path,
  onError,
  onOpened,
}: {
  path: string
  onError?: (message: string) => void
  onOpened?: () => void
}) {
  const [opening, setOpening] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  const open = async () => {
    if (opening) return
    setOpening(true)
    setLocalError(null)
    try {
      await workbenchApi.openWithDefault(path)
      onOpened?.()
    } catch (error) {
      const message = errorMessage(error)
      if (onError) onError(message)
      else setLocalError(message)
    } finally {
      setOpening(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className="editor-tool-icon-button editor-open-default"
        title="使用系统默认应用打开（可直接编辑 Office 文档）"
        aria-label="使用默认应用打开"
        data-testid="open-with-default-app"
        disabled={opening}
        onClick={() => void open()}
      >
        {opening
          ? <LoaderCircle size={13} className="spin" aria-hidden="true" />
          : <ExternalLink size={13} aria-hidden="true" />}
        <span>默认应用</span>
      </button>
      {localError && (
        <span className="editor-default-app-error" role="alert" title={localError}>
          打开失败
        </span>
      )}
    </>
  )
}
