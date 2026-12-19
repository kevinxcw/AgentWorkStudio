import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, LoaderCircle, RefreshCw } from 'lucide-react'
import type { DocumentReadResult, SpreadsheetWorkbook } from '../../../shared/types'
import { readonlyDocumentKindForPath } from '../../../shared/fileKinds'
import { errorMessage, workbenchApi } from '../../api'
import { useWorkbench } from '../components/WorkbenchContext'
import { DefaultAppButton } from '../components/DefaultAppButton'
import { PdfViewer } from '../components/PdfViewer'
import { editorTypographyStyle } from '../editorTypography'

function spreadsheetColumn(index: number): string {
  let value = index + 1
  let label = ''
  while (value > 0) {
    value--
    label = String.fromCharCode(65 + (value % 26)) + label
    value = Math.floor(value / 26)
  }
  return label
}

function SpreadsheetViewer({ workbook }: { workbook: SpreadsheetWorkbook }) {
  const [activeSheet, setActiveSheet] = useState(0)
  useEffect(() => setActiveSheet(0), [workbook])
  const sheet = workbook.sheets[activeSheet]
  if (!sheet) {
    return (
      <div className="placeholder-panel compact" data-testid="spreadsheet-empty">
        <p>这个工作簿没有可显示的工作表。</p>
      </div>
    )
  }
  const columnCount = sheet.rows[0]?.length ?? 0
  return (
    <div className="spreadsheet-viewer" data-testid="spreadsheet-viewer">
      <div className="spreadsheet-tabs" role="tablist" aria-label="工作表">
        {workbook.sheets.map((candidate, index) => (
          <button
            key={`${index}:${candidate.name}`}
            type="button"
            role="tab"
            aria-selected={index === activeSheet}
            className={`spreadsheet-tab ${index === activeSheet ? 'is-active' : ''}`}
            data-testid={`spreadsheet-sheet-${index}`}
            onClick={() => setActiveSheet(index)}
          >
            {candidate.name || `工作表 ${index + 1}`}
          </button>
        ))}
        <span className="spreadsheet-summary" data-testid="spreadsheet-summary">
          {activeSheet + 1} / {workbook.sheets.length} · {sheet.rowCount} 行 × {sheet.columnCount} 列
        </span>
      </div>
      {sheet.truncated && (
        <div className="spreadsheet-notice">
          工作表较大，只读预览仅显示前 {sheet.rows.length} 行、{columnCount} 列。
          完整内容可用“默认应用”打开。
        </div>
      )}
      {sheet.rows.length === 0 || columnCount === 0 ? (
        <div className="placeholder-panel compact"><p>这个工作表为空。</p></div>
      ) : (
        <div className="spreadsheet-scroll" data-testid="spreadsheet-scroll">
          <table className="spreadsheet-table">
            <thead>
              <tr>
                <th className="spreadsheet-corner" aria-label="行与列" />
                {Array.from({ length: columnCount }, (_, column) => (
                  <th key={column} scope="col">{spreadsheetColumn(column)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sheet.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  <th scope="row">{rowIndex + 1}</th>
                  {row.map((cell, columnIndex) => (
                    <td key={columnIndex}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

const KIND_LABEL = {
  pdf: 'PDF',
  docx: 'Word · 只读预览',
  pptx: 'PowerPoint · 只读预览',
  xlsx: 'Excel · 只读预览',
} as const

export function DocumentPane({ appId }: { appId: string }) {
  const { state } = useWorkbench()
  const app = state.apps[appId]
  const path = app?.kind === 'document' ? app.filePath : undefined
  const kind = path ? readonlyDocumentKindForPath(path) : undefined
  const [result, setResult] = useState<DocumentReadResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [reloadToken, setReloadToken] = useState(0)
  const [openError, setOpenError] = useState<string | null>(null)
  const name = useMemo(() => path?.split('/').pop() ?? path ?? '', [path])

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
      style={editorTypographyStyle(state.editorSettings)}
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
          ? <SpreadsheetViewer workbook={result.workbook} />
          : <PdfViewer key={`${path}:${result.mtimeMs}`} base64={result.base64} />}
      </div>
    </div>
  )
}
