import { memo, useEffect, useRef, useState, type CSSProperties } from 'react'
import type { SpreadsheetWorkbook } from '../../../shared/types'
import { useWorkbench } from './WorkbenchContext'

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

function clampSheet(index: number, count: number): number {
  return Math.min(Math.max(0, index), Math.max(0, count - 1))
}

export const SpreadsheetViewer = memo(function SpreadsheetViewer({
  workbook,
  paneId,
}: {
  workbook: SpreadsheetWorkbook
  paneId: string
}) {
  const { dispatch, controller } = useWorkbench()
  const paneUi = controller.getSnapshot().state?.paneUi[paneId]
  const uiRef = useRef(paneUi)
  uiRef.current = paneUi
  const [activeSheet, setActiveSheet] = useState(() =>
    clampSheet(uiRef.current?.documentSheetIndex ?? 0, workbook.sheets.length),
  )
  const sheet = workbook.sheets[activeSheet]
  const zoom = uiRef.current?.documentZoomMode === 'custom'
    ? (uiRef.current?.documentScale ?? 1)
    : 1
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const scrollRef = useRef<HTMLDivElement>(null)
  const hoverRef = useRef(false)
  const restoredScrollRef = useRef(false)
  const saveScrollTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const zoomHudTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [zoomHud, setZoomHud] = useState<{ label: string; id: number } | null>(null)

  const showZoomHud = (percent: number) => {
    setZoomHud({ label: `${Math.round(percent)}%`, id: Date.now() })
    if (zoomHudTimerRef.current) clearTimeout(zoomHudTimerRef.current)
    zoomHudTimerRef.current = setTimeout(() => setZoomHud(null), 1100)
  }

  const persistZoom = (next: number) => {
    const clamped = Math.max(0.5, Math.min(3, next))
    zoomRef.current = clamped
    showZoomHud(clamped * 100)
    dispatch({
      type: 'updatePaneUi',
      paneId,
      patch: { documentZoomMode: 'custom', documentScale: clamped },
    })
  }

  useEffect(() => {
    if (activeSheet >= workbook.sheets.length) {
      setActiveSheet(clampSheet(activeSheet, workbook.sheets.length))
    }
  }, [activeSheet, workbook.sheets.length])

  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll) return
    const savedTop = uiRef.current?.documentScrollTop ?? 0
    const savedLeft = uiRef.current?.documentScrollLeft ?? 0
    const frame = requestAnimationFrame(() => {
      scroll.scrollTop = savedTop
      scroll.scrollLeft = savedLeft
      restoredScrollRef.current = true
    })
    return () => cancelAnimationFrame(frame)
  }, [workbook])

  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll) return
    const onPointerEnter = () => {
      hoverRef.current = true
    }
    const onPointerLeave = () => {
      hoverRef.current = false
    }
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return
      event.preventDefault()
      event.stopPropagation()
      const rect = scroll.getBoundingClientRect()
      const oldZoom = zoomRef.current
      const next = Math.max(0.5, Math.min(3, oldZoom * Math.pow(1.002, -event.deltaY)))
      if (next === oldZoom) return
      const ratio = next / oldZoom
      const localX = scroll.scrollLeft + (event.clientX - rect.left)
      const localY = scroll.scrollTop + (event.clientY - rect.top)
      persistZoom(next)
      requestAnimationFrame(() => {
        scroll.scrollLeft = localX * ratio - (event.clientX - rect.left)
        scroll.scrollTop = localY * ratio - (event.clientY - rect.top)
      })
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.key !== '0') return
      if (!hoverRef.current && !scroll.contains(document.activeElement)) return
      event.preventDefault()
      persistZoom(1)
    }
    scroll.addEventListener('pointerenter', onPointerEnter)
    scroll.addEventListener('pointerleave', onPointerLeave)
    scroll.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKeyDown)
    return () => {
      scroll.removeEventListener('pointerenter', onPointerEnter)
      scroll.removeEventListener('pointerleave', onPointerLeave)
      scroll.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKeyDown)
    }
  })

  useEffect(
    () => () => {
      if (saveScrollTimerRef.current) clearTimeout(saveScrollTimerRef.current)
      if (zoomHudTimerRef.current) clearTimeout(zoomHudTimerRef.current)
      const scroll = scrollRef.current
      if (scroll && restoredScrollRef.current) {
        dispatch({
          type: 'updatePaneUi',
          paneId,
          patch: {
            documentScrollTop: Math.max(0, Math.round(scroll.scrollTop)),
            documentScrollLeft: Math.max(0, Math.round(scroll.scrollLeft)),
          },
        })
      }
    },
    [dispatch, paneId],
  )

  const selectSheet = (index: number) => {
    if (index === activeSheet) return
    setActiveSheet(index)
    restoredScrollRef.current = false
    if (scrollRef.current) scrollRef.current.scrollTo(0, 0)
    dispatch({
      type: 'updatePaneUi',
      paneId,
      patch: {
        documentSheetIndex: index,
        documentScrollTop: undefined,
        documentScrollLeft: undefined,
      },
    })
    requestAnimationFrame(() => {
      restoredScrollRef.current = true
    })
  }

  if (!sheet) {
    return (
      <div className="placeholder-panel compact" data-testid="spreadsheet-empty">
        <p>这个工作簿没有可显示的工作表。</p>
      </div>
    )
  }
  const columnCount = sheet.rows[0]?.length ?? 0
  return (
    <div
      className="spreadsheet-viewer"
      data-testid="spreadsheet-viewer"
      style={{ '--aws-sheet-zoom': zoom } as CSSProperties}
    >
      {zoomHud && (
        <div className="viewer-zoom-hud" data-testid="spreadsheet-zoom-hud" role="status" key={zoomHud.id}>
          {zoomHud.label}
        </div>
      )}
      <div className="spreadsheet-tabs" role="tablist" aria-label="工作表">
        {workbook.sheets.map((candidate, index) => (
          <button
            key={`${index}:${candidate.name}`}
            type="button"
            role="tab"
            aria-selected={index === activeSheet}
            className={`spreadsheet-tab ${index === activeSheet ? 'is-active' : ''}`}
            data-testid={`spreadsheet-sheet-${index}`}
            onClick={() => selectSheet(index)}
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
        <div
          className="spreadsheet-scroll"
          data-testid="spreadsheet-scroll"
          ref={scrollRef}
          tabIndex={0}
          onScroll={(event) => {
            if (!restoredScrollRef.current) return
            const node = event.currentTarget
            if (saveScrollTimerRef.current) clearTimeout(saveScrollTimerRef.current)
            saveScrollTimerRef.current = setTimeout(() => {
              dispatch({
                type: 'updatePaneUi',
                paneId,
                patch: {
                  documentScrollTop: Math.max(0, Math.round(node.scrollTop)),
                  documentScrollLeft: Math.max(0, Math.round(node.scrollLeft)),
                },
              })
            }, 160)
          }}
        >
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
})
