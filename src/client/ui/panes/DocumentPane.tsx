import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, LoaderCircle, RefreshCw } from 'lucide-react'
import type { DocumentReadResult } from '../../../shared/types'
import { readonlyDocumentKindForPath } from '../../../shared/fileKinds'
import { errorMessage, workbenchApi } from '../../api'
import { useWorkbench, useWorkbenchState } from '../components/WorkbenchContext'
import { DefaultAppButton } from '../components/DefaultAppButton'
import { PdfViewer } from '../components/PdfViewer'
import { SpreadsheetViewer } from '../components/SpreadsheetViewer'
import { editorTypographyStyle } from '../editorTypography'

const KIND_LABEL = {
  pdf: 'PDF',
  docx: 'Word · 只读预览',
  pptx: 'PowerPoint · 只读预览',
  xlsx: 'Excel · 只读预览',
} as const

export const DocumentPane = memo(function DocumentPane({ appId, paneId }: { appId: string; paneId: string }) {
  const { dispatch } = useWorkbench()
  const app = useWorkbenchState((state) => state.apps[appId])
  const editorSettings = useWorkbenchState((state) => state.editorSettings)
  const path = app?.kind === 'document' ? app.filePath : undefined
  const kind = path ? readonlyDocumentKindForPath(path) : undefined
  const [result, setResult] = useState<DocumentReadResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [reloadToken, setReloadToken] = useState(0)
  const [openError, setOpenError] = useState<string | null>(null)
  const name = useMemo(() => path?.split('/').pop() ?? path ?? '', [path])
  const previousPathRef = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (previousPathRef.current && previousPathRef.current !== path) {
      dispatch({
        type: 'updatePaneUi',
        paneId,
        patch: {
          documentScrollTop: undefined,
          documentScrollLeft: undefined,
          documentSheetIndex: undefined,
        },
      })
    }
    previousPathRef.current = path
  }, [dispatch, paneId, path])

  useEffect(() => {
    if (!path) return
    let cancelled = false
    setResult(null)
    setError(null)
    setOpenError(null)
    setLoading(true)
    void workbenchApi
      .readDocument(path)
      .then((response) => {
        if (cancelled) return
        setResult(response)
        setLoading(false)
      })
      .catch((caught: unknown) => {
        if (cancelled) return
        setLoading(false)
        setError(errorMessage(caught))
      })
    return () => {
      cancelled = true
    }
  }, [path, reloadToken])

  if (!path || !kind) {
    return (
      <div className="placeholder-panel">
        <AlertTriangle size={22} />
        <p>这个文档窗口没有关联可预览的文件。</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="placeholder-panel" data-testid="document-error">
        <AlertTriangle size={23} color="#ee8c8c" aria-hidden="true" />
        <h3>无法显示这个文档</h3>
        <p className="error-text">{error}</p>
        <div className="document-error-actions">
          <button
            type="button"
            className="primary-button"
            onClick={() => setReloadToken((token) => token + 1)}
          >
            <RefreshCw size={13} /> 重新读取
          </button>
          <DefaultAppButton path={path} onError={setOpenError} />
        </div>
        {openError && <p className="error-text" role="alert">无法用默认应用打开：{openError}</p>}
      </div>
    )
  }

  if (loading || !result) {
    return (
      <div className="placeholder-panel compact" data-testid="document-loading">
        <LoaderCircle size={21} className="spin" aria-hidden="true" />
        <p>
          {kind === 'docx' || kind === 'pptx'
            ? '正在使用本机 LibreOffice 准备只读预览…'
            : kind === 'xlsx'
              ? '正在读取工作表…'
              : '正在读取 PDF…'}
        </p>
      </div>
    )
  }

  return (
    <div
      className="editor-shell document-shell"
      data-testid="document-shell"
      data-readonly="true"
      style={editorTypographyStyle(editorSettings)}
    >
      <div className="editor-toolbar document-toolbar">
        <div className="editor-file-meta">
          <span className="editor-file-name">{name}</span>
          <span className="editor-file-path" title={path}>{path}</span>
        </div>
        <span className="document-kind-label">{KIND_LABEL[kind]}</span>
        {kind === 'docx' || kind === 'pptx' ? (
          <span className="document-converted-label" title="此 PDF 预览由本机 LibreOffice 转换，不会上传文件">
            本机转换为 PDF
          </span>
        ) : null}
        <DefaultAppButton path={path} onError={setOpenError} />
      </div>
      {openError && (
        <div className="editor-save-error" role="alert">
          <AlertTriangle size={13} aria-hidden="true" /> 无法用默认应用打开：{openError}
        </div>
      )}
      <div className="document-content">
        {result.kind === 'xlsx'
          ? <SpreadsheetViewer workbook={result.workbook} paneId={paneId} />
          : <PdfViewer key={`${path}:${result.mtimeMs}`} base64={result.base64} paneId={paneId} />}
      </div>
    </div>
  )
})
