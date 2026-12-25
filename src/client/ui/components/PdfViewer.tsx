import { memo, useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { AlertTriangle, LoaderCircle, Minus, Plus } from 'lucide-react'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import PdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker&inline'
import type { DocumentZoomMode } from '../../../shared/types'
import { useWorkbench } from './WorkbenchContext'

const PDF_ASSET_ROOT = '/agent-work-studio/assets/pdfjs/'
const MIN_SCALE = 0.2
const MAX_SCALE = 6
/** A wheel/button gesture settles before rasterizing crisp pages. */
const ZOOM_SETTLE_MS = 140

function clampScale(scale: number): number {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale))
}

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

interface ViewportSize {
  width: number
  height: number
}

function fitScaleFor(mode: 'width' | 'page', firstPage: PageSize | null, stage: ViewportSize): number {
  if (!firstPage || stage.width <= 0) return 1
  const fitWidth = Math.max(
    MIN_SCALE,
    Math.min(MAX_SCALE, (stage.width - 48) / firstPage.width),
  )
  if (mode === 'width') return fitWidth
  if (stage.height <= 0) return fitWidth
  return Math.max(
    MIN_SCALE,
    Math.min(fitWidth, (stage.height - 48) / firstPage.height),
  )
}

function scaleForZoomMode(
  mode: DocumentZoomMode,
  customScale: number,
  firstPage: PageSize | null,
  stage: ViewportSize,
): number {
  return mode === 'custom'
    ? clampScale(customScale)
    : fitScaleFor(mode, firstPage, stage)
}

/**
 * One page with two React-owned canvases. The visible canvas is never resized
 * or cleared while a new zoom level is rendered: the hidden buffer receives
 * the new bitmap and becomes visible only after PDF.js settles successfully.
 * Page dimensions are CSS variables driven by the parent's preview scale, so
 * the old bitmap stretches with the gesture while the crisp replacement is on
 * its way. This is what keeps zooming free of blank frames.
 */
const PdfPageCanvas = memo(function PdfPageCanvas({
  pdf,
  pageNumber,
  renderScale,
  fallbackSize,
  scrollRoot,
}: {
  pdf: PDFDocumentProxy
  pageNumber: number
  renderScale: number
  fallbackSize: PageSize
  scrollRoot: RefObject<HTMLDivElement | null>
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasARef = useRef<HTMLCanvasElement>(null)
  const canvasBRef = useRef<HTMLCanvasElement>(null)
  const activeSlotRef = useRef<0 | 1>(0)
  const [activeSlot, setActiveSlot] = useState<0 | 1>(0)
  const [visible, setVisible] = useState(pageNumber <= 1)
  const [baseSize, setBaseSize] = useState<PageSize | null>(null)
  const [hasRender, setHasRender] = useState(false)
  const [renderError, setRenderError] = useState<string | null>(null)
  const renderedRef = useRef<{ pdf: PDFDocumentProxy; scale: number } | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host || !scrollRoot.current) return
    const observer = new IntersectionObserver(
      (entries) => {
        setVisible(entries.some((entry) => entry.isIntersecting))
      },
      { root: scrollRoot.current, rootMargin: '700px 0px' },
    )
    observer.observe(host)
    return () => observer.disconnect()
  }, [scrollRoot])

  useEffect(() => {
    if (!visible) return
    if (renderedRef.current?.pdf === pdf && renderedRef.current?.scale === renderScale) return
    let cancelled = false
    let task: { cancel(): void; promise: Promise<void> } | null = null
    let page: PDFPageProxy | null = null
    const targetSlot = (1 - activeSlotRef.current) as 0 | 1
    const canvas = targetSlot === 0 ? canvasARef.current : canvasBRef.current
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
        const baseViewport = loadedPage.getViewport({ scale: 1 })
        setBaseSize((previous) =>
          previous
          && Math.abs(previous.width - baseViewport.width) < 0.01
          && Math.abs(previous.height - baseViewport.height) < 0.01
            ? previous
            : { width: baseViewport.width, height: baseViewport.height },
        )
        const viewport = loadedPage.getViewport({ scale: renderScale })
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
        canvas.width = Math.max(1, Math.floor(viewport.width * pixelRatio))
        canvas.height = Math.max(1, Math.floor(viewport.height * pixelRatio))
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
      .then(() => {
        if (cancelled) return
        activeSlotRef.current = targetSlot
        setActiveSlot(targetSlot)
        setHasRender(true)
        renderedRef.current = { pdf, scale: renderScale }
      })
      .catch((error: unknown) => {
        if (cancelled || (error instanceof Error && error.name === 'RenderingCancelledException')) return
        // Keep the previous visible bitmap in place; the error is an overlay.
        setRenderError(readablePdfError(error))
      })
    return () => {
      cancelled = true
      task?.cancel()
      page?.cleanup()
    }
  }, [pageNumber, pdf, renderScale, visible])

  const base = baseSize ?? fallbackSize
  const pageStyle = {
    '--pdf-page-base-width': `${base.width}px`,
    '--pdf-page-base-height': `${base.height}px`,
  } as CSSProperties
  return (
    <div
      ref={hostRef}
      className={`pdf-page ${renderError ? 'has-error' : ''}`}
      style={pageStyle}
      data-testid={`pdf-page-${pageNumber}`}
      role="img"
      aria-label={`PDF 第 ${pageNumber} 页`}
    >
      <canvas
        ref={canvasARef}
        className={`pdf-page-canvas ${activeSlot === 0 && hasRender ? 'is-active' : ''}`}
        aria-hidden={activeSlot !== 0 || !hasRender}
      />
      <canvas
        ref={canvasBRef}
        className={`pdf-page-canvas ${activeSlot === 1 && hasRender ? 'is-active' : ''}`}
        aria-hidden={activeSlot !== 1 || !hasRender}
      />
      {renderError ? (
        <span className="pdf-page-error">
          <AlertTriangle size={14} aria-hidden="true" /> 第 {pageNumber} 页无法渲染：{renderError}
        </span>
      ) : (
        !hasRender && (
          <span className="pdf-page-pending" aria-hidden="true">
            <LoaderCircle size={15} className="spin" /> {pageNumber}
          </span>
        )
      )}
    </div>
  )
})

/**
 * Offline PDF canvas viewer used for PDF files and for Word/PowerPoint preview
 * PDFs produced by the Host. The worker and all CMap/font/WASM assets stay on
 * the same origin; pages render lazily.
 *
 * Zoom is an interaction preview plus a settled rasterization:
 * - wheel events only accumulate a target scale in refs; no workbench state,
 *   no React rerender and no PDF.js call happens per event;
 * - one animation frame updates one inherited CSS scale and keeps the page
 *   point under the pointer anchored, stretching the last finished bitmap;
 * - after the gesture pauses, a single render scale change rasterizes visible
 *   pages into double buffers and swaps only after each render succeeds.
 */
export const PdfViewer = memo(function PdfViewer({ base64, paneId }: { base64: string; paneId: string }) {
  const { dispatch, controller } = useWorkbench()
  const paneUi = controller.getSnapshot().state?.paneUi[paneId]
  const uiRef = useRef(paneUi)
  uiRef.current = paneUi
  const stageRef = useRef<HTMLDivElement>(null)
  const pagesRef = useRef<HTMLDivElement>(null)
  const zoomLabelRef = useRef<HTMLSpanElement>(null)
  const stageSizeRef = useRef<ViewportSize>({ width: 0, height: 0 })
  const firstPageRef = useRef<PageSize | null>(null)
  const pdfRef = useRef<PDFDocumentProxy | null>(null)
  const zoomModeRef = useRef<DocumentZoomMode>(uiRef.current?.documentZoomMode ?? 'width')
  const customScaleRef = useRef(clampScale(uiRef.current?.documentScale ?? 1))
  const scaleRef = useRef(scaleForZoomMode(
    zoomModeRef.current,
    customScaleRef.current,
    null,
    stageSizeRef.current,
  ))
  const targetScaleRef = useRef(scaleRef.current)
  const currentZoomRef = useRef<DocumentZoomMode>(zoomModeRef.current)
  const previewFrameRef = useRef<number | null>(null)
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const zoomHudTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const saveScrollTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const gestureAnchorRef = useRef<{ x: number; y: number } | null>(null)
  const restoredScrollRef = useRef(false)

  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [firstPage, setFirstPage] = useState<PageSize | null>(null)
  const [zoom, setZoom] = useState<DocumentZoomMode>(zoomModeRef.current)
  const [renderScale, setRenderScale] = useState(() => scaleRef.current)
  const [zoomHud, setZoomHud] = useState<{ label: string; id: number } | null>(null)

  pdfRef.current = pdf
  firstPageRef.current = firstPage

  const showZoomHud = (percent: number) => {
    setZoomHud({ label: `${Math.round(percent)}%`, id: Date.now() })
    if (zoomHudTimerRef.current) clearTimeout(zoomHudTimerRef.current)
    zoomHudTimerRef.current = setTimeout(() => setZoomHud(null), 1100)
  }

  const setZoomLabel = (scale: number) => {
    const label = zoomLabelRef.current
    if (label) label.textContent = `${Math.round(scale * 100)}%`
  }

  /** Update the layout preview without React or PDF.js work. */
  const applyVisualScale = (next: number, anchor: { x: number; y: number } | null) => {
    const pages = pagesRef.current
    const stage = stageRef.current
    if (!pages || !stage) {
      scaleRef.current = next
      return
    }
    const previous = scaleRef.current
    if (Math.abs(next - previous) < 0.0001) return

    const stageRect = stage.getBoundingClientRect()
    const preferredX = anchor?.x ?? stageRect.left + stage.clientWidth / 2
    const preferredY = anchor?.y ?? stageRect.top + stage.clientHeight / 2
    let pageElement: HTMLElement | null = null
    let unitX = 0
    let unitY = 0
    let pointerX = preferredX
    let pointerY = preferredY
    let bestDistance = Number.POSITIVE_INFINITY

    // Find the page under the pointer (or the closest visible page when the
    // pointer is over a gap) and remember the normalized point inside it.
    for (const candidate of pages.querySelectorAll<HTMLElement>('.pdf-page')) {
      const rect = candidate.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) continue
      const inside = preferredX >= rect.left && preferredX <= rect.right
        && preferredY >= rect.top && preferredY <= rect.bottom
      const distance = inside
        ? 0
        : (preferredX < rect.left ? rect.left - preferredX : preferredX > rect.right ? preferredX - rect.right : 0) ** 2
          + (preferredY < rect.top ? rect.top - preferredY : preferredY > rect.bottom ? preferredY - rect.bottom : 0) ** 2
      if (distance >= bestDistance) continue
      bestDistance = distance
      pageElement = candidate
      const clampedX = Math.min(rect.right, Math.max(rect.left, preferredX))
      const clampedY = Math.min(rect.bottom, Math.max(rect.top, preferredY))
      unitX = (clampedX - rect.left) / rect.width
      unitY = (clampedY - rect.top) / rect.height
      pointerX = clampedX
      pointerY = clampedY
      if (inside) break
    }

    const before = pageElement?.getBoundingClientRect()
    pages.style.setProperty('--pdf-preview-scale', String(next))
    scaleRef.current = next
    setZoomLabel(next)

    if (pageElement && before) {
      const after = pageElement.getBoundingClientRect()
      stage.scrollLeft += after.left + unitX * after.width - pointerX
      stage.scrollTop += after.top + unitY * after.height - pointerY
    } else {
      // No page yet (for example while the document is still loading):
      // preserve the center as closely as possible without a layout pass.
      const ratio = next / previous
      stage.scrollLeft = (stage.scrollLeft + stage.clientWidth / 2) * ratio - stage.clientWidth / 2
      stage.scrollTop = (stage.scrollTop + stage.clientHeight / 2) * ratio - stage.clientHeight / 2
    }
  }

  const schedulePreview = (anchor: { x: number; y: number } | null) => {
    gestureAnchorRef.current = anchor
    if (previewFrameRef.current !== null) return
    previewFrameRef.current = requestAnimationFrame(() => {
      previewFrameRef.current = null
      const target = clampScale(targetScaleRef.current)
      if (Math.abs(target - scaleRef.current) < 0.0001) return
      applyVisualScale(target, gestureAnchorRef.current)
    })
  }

  const commitZoom = (mode: DocumentZoomMode, target: number, custom: number) => {
    if (!pdfRef.current) return
    if (previewFrameRef.current !== null) {
      cancelAnimationFrame(previewFrameRef.current)
      previewFrameRef.current = null
    }
    const finalScale = clampScale(target)
    if (Math.abs(finalScale - scaleRef.current) > 0.0001) {
      applyVisualScale(finalScale, gestureAnchorRef.current)
    }
    targetScaleRef.current = finalScale
    modeRefSet(mode)
    customScaleRef.current = clampScale(custom)
    setRenderScale(finalScale)
    dispatch({
      type: 'updatePaneUi',
      paneId,
      patch: { documentZoomMode: mode, documentScale: customScaleRef.current },
    })
    showZoomHud(finalScale * 100)
  }

  const modeRefSet = (mode: DocumentZoomMode) => {
    zoomModeRef.current = mode
    currentZoomRef.current = mode
    setZoom(mode)
  }

  const scheduleSettle = () => {
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current)
    settleTimerRef.current = setTimeout(() => {
      settleTimerRef.current = undefined
      commitZoom(zoomModeRef.current, targetScaleRef.current, customScaleRef.current)
    }, ZOOM_SETTLE_MS)
  }

  const setCustom = (next: number) => {
    if (!pdfRef.current) return
    const clamped = clampScale(next)
    targetScaleRef.current = clamped
    customScaleRef.current = clamped
    if (currentZoomRef.current !== 'custom') modeRefSet('custom')
    schedulePreview(null)
    scheduleSettle()
  }

  const setZoomMode = (mode: 'width' | 'page') => {
    if (!pdfRef.current) return
    modeRefSet(mode)
    targetScaleRef.current = scaleForZoomMode(
      mode,
      customScaleRef.current,
      firstPageRef.current,
      stageSizeRef.current,
    )
    schedulePreview(null)
    scheduleSettle()
  }

  // Document lifetime. A new file cancels the loading task and starts from the
  // persisted zoom preference for this pane.
  useEffect(() => {
    let cancelled = false
    let loadingTask: ReturnType<typeof pdfjs.getDocument> | null = null
    setPdf(null)
    setError(null)
    setLoading(true)
    setFirstPage(null)
    restoredScrollRef.current = false
    setRenderScale(1)
    pdfRef.current = null
    firstPageRef.current = null
    stageSizeRef.current = { width: 0, height: 0 }
    if (stageRef.current) {
      stageSizeRef.current = {
        width: stageRef.current.clientWidth,
        height: stageRef.current.clientHeight,
      }
    }
    zoomModeRef.current = uiRef.current?.documentZoomMode ?? 'width'
    customScaleRef.current = clampScale(uiRef.current?.documentScale ?? 1)
    currentZoomRef.current = zoomModeRef.current
    setZoom(zoomModeRef.current)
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
          const nextFirstPage = { width: viewport.width, height: viewport.height }
          const initialScale = scaleForZoomMode(
            zoomModeRef.current,
            customScaleRef.current,
            nextFirstPage,
            stageSizeRef.current,
          )
          scaleRef.current = initialScale
          targetScaleRef.current = initialScale
          firstPageRef.current = nextFirstPage
          setFirstPage(nextFirstPage)
          setRenderScale(initialScale)
          page.cleanup()
          setPdf(document)
          pdfRef.current = document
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
    // base64 is the only document input; paneId and persisted UI are read at
    // load time and the stable dispatch/setters need no effect dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base64])

  // Measure the scroll viewport once; resizing a fit-mode window recomputes
  // the visual scale without a React render per pointer frame.
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const measure = () => {
      const nextSize = { width: stage.clientWidth, height: stage.clientHeight }
      const previous = stageSizeRef.current
      if (nextSize.width === previous.width && nextSize.height === previous.height) return
      stageSizeRef.current = nextSize
      if (
        pdfRef.current
        && firstPageRef.current
        && zoomModeRef.current !== 'custom'
      ) {
        const nextScale = scaleForZoomMode(
          zoomModeRef.current,
          customScaleRef.current,
          firstPageRef.current,
          nextSize,
        )
        if (Math.abs(nextScale - targetScaleRef.current) > 0.0005) {
          targetScaleRef.current = nextScale
          schedulePreview(null)
          scheduleSettle()
        }
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    return () => observer.disconnect()
    // Helpers are stable over refs and React setters; only the live element is
    // needed here, and every document mount shares this observer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error])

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

  // One set of native listeners for the current document. High-frequency wheel
  // events never reinstall effects or dispatch React/workbench state.
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    let hovering = false
    const onPointerEnter = () => { hovering = true }
    const onPointerLeave = () => { hovering = false }
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || !pdfRef.current) return
      event.preventDefault()
      event.stopPropagation()
      const previous = targetScaleRef.current
      const next = clampScale(previous * Math.pow(1.002, -event.deltaY))
      if (next === previous) return
      targetScaleRef.current = next
      customScaleRef.current = next
      if (currentZoomRef.current !== 'custom') modeRefSet('custom')
      gestureAnchorRef.current = { x: event.clientX, y: event.clientY }
      schedulePreview({ x: event.clientX, y: event.clientY })
      scheduleSettle()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.key !== '0') return
      if (!hovering && !stage.contains(document.activeElement)) return
      event.preventDefault()
      const next = scaleForZoomMode(
        'width',
        customScaleRef.current,
        firstPageRef.current,
        stageSizeRef.current,
      )
      modeRefSet('width')
      targetScaleRef.current = next
      schedulePreview(null)
      scheduleSettle()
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
    // The listeners only read refs and stable setters. Reinstalling on every
    // React render (zoom HUD, scroll persistence) would make zoom feel laggy.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error, pdf])

  useEffect(
    () => () => {
      if (previewFrameRef.current !== null) cancelAnimationFrame(previewFrameRef.current)
      if (settleTimerRef.current) clearTimeout(settleTimerRef.current)
      if (saveScrollTimerRef.current) clearTimeout(saveScrollTimerRef.current)
      if (zoomHudTimerRef.current) clearTimeout(zoomHudTimerRef.current)
      const stage = stageRef.current
      if (stage && restoredScrollRef.current) {
        dispatch({
          type: 'updatePaneUi',
          paneId,
          patch: {
            documentScrollTop: Math.max(0, Math.round(stage.scrollTop)),
            documentScrollLeft: Math.max(0, Math.round(stage.scrollLeft)),
          },
        })
      }
    },
    [dispatch, paneId],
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

  const visibleScale = scaleRef.current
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
            onClick={() => setCustom(targetScaleRef.current / 1.2)}
          >
            <Minus size={14} />
          </button>
          <span className="image-zoom-label" data-testid="pdf-zoom-label" ref={zoomLabelRef}>
            {Math.round(visibleScale * 100)}%
          </span>
          <button
            type="button"
            className="image-control-button"
            title="放大"
            aria-label="放大 PDF"
            disabled={!pdf}
            onClick={() => setCustom(targetScaleRef.current * 1.2)}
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
          }, 180)
        }}
      >
        {loading && (
          <div className="pdf-loading">
            <LoaderCircle size={19} className="spin" /> 正在解析 PDF…
          </div>
        )}
        {pdf && firstPage && (
          <div
            className="pdf-pages"
            ref={pagesRef}
            style={{ '--pdf-preview-scale': String(scaleRef.current) } as CSSProperties}
          >
            {Array.from({ length: pdf.numPages }, (_, index) => (
              <PdfPageCanvas
                key={index + 1}
                pdf={pdf}
                pageNumber={index + 1}
                renderScale={renderScale}
                fallbackSize={firstPage}
                scrollRoot={stageRef}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
})
