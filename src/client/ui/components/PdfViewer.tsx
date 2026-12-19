import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, LoaderCircle, Minus, Plus } from 'lucide-react'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import PdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker&inline'
import type { DocumentZoomMode } from '../../../shared/types'
import { useWorkbench } from './WorkbenchContext'

const PDF_ASSET_ROOT = '/agent-work-studio/assets/pdfjs/'

function decodeBase64(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function readablePdfError(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  if (error.name === 'PasswordException') return '这个 PDF 受密码保护，暂不支持预览。'
  if (error.name === 'InvalidPDFException') return 'PDF 文件结构无效或已损坏。'
  return error.message || 'PDF 无法读取。'
}

interface PageSize {
  width: number
  height: number
}

function PdfPageCanvas({
  pdf,
  pageNumber,
  scale,
  scrollRoot,
  estimate,
}: {
  pdf: PDFDocumentProxy
  pageNumber: number
  scale: number
  scrollRoot: React.RefObject<HTMLDivElement | null>
  estimate: PageSize | null
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [visible, setVisible] = useState(pageNumber <= 1)
  const [size, setSize] = useState<PageSize | null>(null)
  const [renderError, setRenderError] = useState<string | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host || !scrollRoot.current) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true)
      },
      { root: scrollRoot.current, rootMargin: '700px 0px' },
    )
    observer.observe(host)
    return () => observer.disconnect()
  }, [scrollRoot])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    let task: { cancel(): void; promise: Promise<void> } | null = null
    let page: PDFPageProxy | null = null
    const canvas = canvasRef.current
    if (!canvas) return
    setRenderError(null)
    void pdf
      .getPage(pageNumber)
      .then((loadedPage) => {
        if (cancelled) {
          loadedPage.cleanup()
          return
        }
        page = loadedPage
        const viewport = loadedPage.getViewport({ scale })
        setSize({ width: viewport.width, height: viewport.height })
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
        canvas.width = Math.max(1, Math.floor(viewport.width * pixelRatio))
        canvas.height = Math.max(1, Math.floor(viewport.height * pixelRatio))
        canvas.style.width = `${Math.floor(viewport.width)}px`
        canvas.style.height = `${Math.floor(viewport.height)}px`
        const context = canvas.getContext('2d', { alpha: false })
        if (!context) throw new Error('当前环境无法创建 PDF 画布。')
        const renderTask = loadedPage.render({
          canvas,
          canvasContext: context,
          viewport,
          transform: pixelRatio === 1 ? undefined : [pixelRatio, 0, 0, pixelRatio, 0, 0],
        })
        task = { cancel: () => renderTask.cancel(), promise: renderTask.promise }
        return renderTask.promise
      })
      .catch((error: unknown) => {
        if (cancelled || (error instanceof Error && error.name === 'RenderingCancelledException')) return
        setRenderError(readablePdfError(error))
      })
    return () => {
      cancelled = true
      task?.cancel()
      page?.cleanup()
    }
  }, [pageNumber, pdf, scale, visible])

  const placeholder = estimate ?? { width: 612, height: 792 }
  const width = size?.width ?? placeholder.width * scale
  const height = size?.height ?? placeholder.height * scale
  return (
    <div
      ref={hostRef}
      className={`pdf-page ${renderError ? 'has-error' : ''}`}
      style={{ width: `${Math.max(1, Math.round(width))}px`, height: `${Math.max(1, Math.round(height))}px` }}
      data-testid={`pdf-page-${pageNumber}`}
    >
      <canvas
        ref={canvasRef}
        className="pdf-page-canvas"
        role="img"
        aria-label={`PDF 第 ${pageNumber} 页`}
      />
      {renderError ? (
        <span className="pdf-page-error">
          <AlertTriangle size={14} aria-hidden="true" /> 第 {pageNumber} 页无法渲染：{renderError}
        </span>
      ) : (
        !size && (
          <span className="pdf-page-pending" aria-hidden="true">
            <LoaderCircle size={15} className="spin" /> {pageNumber}
          </span>
        )
      )}
    </div>
  )
}

/**
 * Offline PDF canvas viewer used for PDF files and for Word/PowerPoint preview
 * PDFs produced by the Host. The worker and all CMap/font/WASM assets stay on
 * the same origin; pages are rendered lazily and cancelled when zooming.
 */
export function PdfViewer({ base64, paneId }: { base64: string; paneId: string }) {
  const { state, dispatch } = useWorkbench()
  const uiRef = useRef(state.paneUi[paneId])
  uiRef.current = state.paneUi[paneId]
  const stageRef = useRef<HTMLDivElement>(null)
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [firstPage, setFirstPage] = useState<PageSize | null>(null)
  const [stage, setStage] = useState({ width: 0, height: 0 })
  const [zoom, setZoom] = useState<DocumentZoomMode>(
    () => uiRef.current?.documentZoomMode ?? 'width',
  )
  const [customScale, setCustomScale] = useState(
    () => uiRef.current?.documentScale ?? 1,
  )
  const customScaleRef = useRef(customScale)
  customScaleRef.current = customScale
  const scaleRef = useRef(1)
  const [zoomHud, setZoomHud] = useState<{ label: string; id: number } | null>(null)
  const hoverRef = useRef(false)
  const restoredScrollRef = useRef(false)
  const saveScrollTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const zoomHudTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const showZoomHud = (percent: number) => {
    setZoomHud({ label: `${Math.round(percent)}%`, id: Date.now() })
    if (zoomHudTimerRef.current) clearTimeout(zoomHudTimerRef.current)
    zoomHudTimerRef.current = setTimeout(() => setZoomHud(null), 1100)
  }

  useEffect(() => {
    let cancelled = false
    let loadingTask: ReturnType<typeof pdfjs.getDocument> | null = null
    setPdf(null)
    setError(null)
    setLoading(true)
    setFirstPage(null)
    restoredScrollRef.current = false
    try {
      const worker = pdfjs.PDFWorker.create({ port: new PdfWorker() })
      loadingTask = pdfjs.getDocument({
        data: decodeBase64(base64),
        worker,
        cMapUrl: `${PDF_ASSET_ROOT}cmaps/`,
        cMapPacked: true,
        standardFontDataUrl: `${PDF_ASSET_ROOT}standard_fonts/`,
        wasmUrl: `${PDF_ASSET_ROOT}wasm/`,
        iccUrl: `${PDF_ASSET_ROOT}iccs/`,
        useWorkerFetch: true,
        isEvalSupported: false,
      })
      void loadingTask.promise
        .then(async (document) => {
          if (cancelled) {
            await document.destroy()
            return
          }
          const page = await document.getPage(1)
          if (cancelled) return
          const viewport = page.getViewport({ scale: 1 })
          setFirstPage({ width: viewport.width, height: viewport.height })
          setPdf(document)
          setLoading(false)
        })
        .catch((caught: unknown) => {
          if (cancelled) return
          setLoading(false)
          setError(readablePdfError(caught))
        })
    } catch (caught) {
      setLoading(false)
      setError(readablePdfError(caught))
      return
    }
    return () => {
      cancelled = true
      void loadingTask?.destroy()
    }
  }, [base64])

  useEffect(() => {
    const stageElement = stageRef.current
    if (!stageElement) return
    const measure = () => setStage({ width: stageElement.clientWidth, height: stageElement.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stageElement)
    return () => observer.disconnect()
  }, [pdf])

  const fitWidth = firstPage && stage.width > 0
    ? Math.max(0.2, Math.min(6, (stage.width - 48) / firstPage.width))
    : 1
  const fitPage = firstPage && stage.width > 0 && stage.height > 0
    ? Math.max(0.2, Math.min(fitWidth, (stage.height - 48) / firstPage.height))
    : fitWidth
  const scale = zoom === 'width' ? fitWidth : zoom === 'page' ? fitPage : customScale
  scaleRef.current = scale
  const setCustom = (next: number) => {
    const clamped = Math.max(0.2, Math.min(6, next))
    customScaleRef.current = clamped
    setCustomScale(clamped)
    setZoom('custom')
    scaleRef.current = clamped
    showZoomHud(clamped * 100)
    dispatch({
      type: 'updatePaneUi',
      paneId,
      patch: { documentZoomMode: 'custom', documentScale: clamped },
    })
  }
  const setZoomMode = (mode: 'width' | 'page') => {
    setZoom(mode)
    const nextScale = mode === 'width' ? fitWidth : fitPage
    scaleRef.current = nextScale
    showZoomHud(nextScale * 100)
    dispatch({
      type: 'updatePaneUi',
      paneId,
      patch: { documentZoomMode: mode, documentScale: customScaleRef.current },
    })
  }

  useEffect(() => {
    if (!pdf || restoredScrollRef.current) return
    const stage = stageRef.current
    if (!stage) return
    const savedTop = uiRef.current?.documentScrollTop ?? 0
    const savedLeft = uiRef.current?.documentScrollLeft ?? 0
    const frame = requestAnimationFrame(() => {
      stage.scrollTop = savedTop
      stage.scrollLeft = savedLeft
      restoredScrollRef.current = true
    })
    return () => cancelAnimationFrame(frame)
  }, [pdf])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const onPointerEnter = () => {
      hoverRef.current = true
    }
    const onPointerLeave = () => {
      hoverRef.current = false
    }
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || !pdf) return
      event.preventDefault()
      event.stopPropagation()
      const rect = stage.getBoundingClientRect()
      const oldScale = scaleRef.current
      const next = Math.max(0.2, Math.min(6, oldScale * Math.pow(1.002, -event.deltaY)))
      if (next === oldScale) return
      const ratio = next / oldScale
      const localX = stage.scrollLeft + (event.clientX - rect.left)
      const localY = stage.scrollTop + (event.clientY - rect.top)
      setCustom(next)
      requestAnimationFrame(() => {
        stage.scrollLeft = localX * ratio - (event.clientX - rect.left)
        stage.scrollTop = localY * ratio - (event.clientY - rect.top)
      })
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.key !== '0') return
      if (!hoverRef.current && !stage.contains(document.activeElement)) return
      event.preventDefault()
      setZoomMode('width')
    }
    stage.addEventListener('pointerenter', onPointerEnter)
    stage.addEventListener('pointerleave', onPointerLeave)
    stage.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKeyDown)
    return () => {
      stage.removeEventListener('pointerenter', onPointerEnter)
      stage.removeEventListener('pointerleave', onPointerLeave)
      stage.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKeyDown)
    }
  })

  useEffect(
    () => () => {
      if (saveScrollTimerRef.current) clearTimeout(saveScrollTimerRef.current)
      if (zoomHudTimerRef.current) clearTimeout(zoomHudTimerRef.current)
    },
    [],
  )

  if (error) {
    return (
      <div className="placeholder-panel pdf-error" data-testid="pdf-error">
        <AlertTriangle size={23} color="#ee8c8c" aria-hidden="true" />
        <h3>无法显示这个 PDF</h3>
        <p className="error-text">{error}</p>
      </div>
    )
  }

  return (
    <div className="pdf-viewer" data-testid="pdf-viewer" data-readonly="true">
      <div className="pdf-toolbar" role="toolbar" aria-label="PDF 查看">
        <span className="pdf-page-status" data-testid="pdf-page-count">
          {pdf ? `共 ${pdf.numPages} 页` : '正在读取 PDF…'}
        </span>
        <div className="image-zoom-controls pdf-zoom-controls" role="group" aria-label="PDF 缩放">
          <button
            type="button"
            className="image-control-button"
            title="缩小"
            aria-label="缩小 PDF"
            disabled={!pdf}
            onClick={() => setCustom(scale / 1.2)}
          >
            <Minus size={14} />
          </button>
          <span className="image-zoom-label" data-testid="pdf-zoom-label">{Math.round(scale * 100)}%</span>
          <button
            type="button"
            className="image-control-button"
            title="放大"
            aria-label="放大 PDF"
            disabled={!pdf}
            onClick={() => setCustom(scale * 1.2)}
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            className={`image-control-text ${zoom === 'width' ? 'is-active' : ''}`}
            aria-pressed={zoom === 'width'}
            disabled={!pdf}
            onClick={() => setZoomMode('width')}
          >
            适应宽度
          </button>
          <button
            type="button"
            className={`image-control-text ${zoom === 'page' ? 'is-active' : ''}`}
            aria-pressed={zoom === 'page'}
            disabled={!pdf}
            onClick={() => setZoomMode('page')}
          >
            整页
          </button>
        </div>
      </div>
      {zoomHud && (
        <div className="viewer-zoom-hud" data-testid="pdf-zoom-hud" role="status" key={zoomHud.id}>
          {zoomHud.label}
        </div>
      )}
      <div
        className="pdf-stage"
        ref={stageRef}
        data-testid="pdf-stage"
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
        {loading && (
          <div className="pdf-loading">
            <LoaderCircle size={19} className="spin" /> 正在解析 PDF…
          </div>
        )}
        {pdf && (
          <div className="pdf-pages">
            {Array.from({ length: pdf.numPages }, (_, index) => (
              <PdfPageCanvas
                key={index + 1}
                pdf={pdf}
                pageNumber={index + 1}
                scale={scale}
                scrollRoot={stageRef}
                estimate={firstPage}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
