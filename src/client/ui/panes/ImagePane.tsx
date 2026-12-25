import { memo, useEffect, useRef, useState } from 'react'
import { AlertTriangle, LoaderCircle, RefreshCw, ZoomIn, ZoomOut } from 'lucide-react'
import { errorMessage, workbenchApi } from '../../api'
import { useWorkbench, useWorkbenchState } from '../components/WorkbenchContext'
import { DefaultAppButton } from '../components/DefaultAppButton'

interface LoadedImage {
  url: string
  mime: string
  size: number
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

function decodeBase64(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/**
 * Read-only image window. The renderer receives a local Blob URL created from
 * bytes read by the Host; it never asks the browser to fetch a file:// path.
 */
export const ImagePane = memo(function ImagePane({ appId, paneId }: { appId: string; paneId: string }) {
  const { dispatch, controller } = useWorkbench()
  const app = useWorkbenchState((state) => state.apps[appId])
  const paneUi = controller.getSnapshot().state?.paneUi[paneId]
  const path = app?.kind === 'image' ? app.filePath : undefined
  const uiRef = useRef(paneUi)
  uiRef.current = paneUi
  const [loaded, setLoaded] = useState<LoadedImage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [reloadToken, setReloadToken] = useState(0)
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null)
  const [zoom, setZoom] = useState<number | 'fit'>(() => uiRef.current?.imageZoom ?? 'fit')
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const [zoomHud, setZoomHud] = useState<{ label: string; id: number } | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const hoverRef = useRef(false)
  const pathRef = useRef(path)
  const restoredScrollRef = useRef(false)
  const saveScrollTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const zoomHudTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const showZoomHud = (next: number | 'fit', fitScale: number) => {
    const label = `${Math.round((next === 'fit' ? fitScale : next) * 100)}%`
    setZoomHud({ label, id: Date.now() })
    if (zoomHudTimerRef.current) clearTimeout(zoomHudTimerRef.current)
    zoomHudTimerRef.current = setTimeout(() => setZoomHud(null), 1100)
  }

  const applyZoom = (next: number | 'fit', fitScale: number) => {
    const clamped = next === 'fit' ? 'fit' : Math.min(8, Math.max(0.05, next))
    zoomRef.current = clamped
    setZoom(clamped)
    showZoomHud(clamped, fitScale)
    dispatch({
      type: 'updatePaneUi',
      paneId,
      patch: { imageZoom: clamped },
    })
  }

  useEffect(() => {
    if (!path) return
    let cancelled = false
    let objectUrl: string | null = null
    setLoaded(null)
    setError(null)
    setLoading(true)
    setNatural(null)
    if (pathRef.current !== path) {
      pathRef.current = path
      setZoom('fit')
      dispatch({
        type: 'updatePaneUi',
        paneId,
        patch: { imageZoom: 'fit', imageScrollTop: undefined, imageScrollLeft: undefined },
      })
    } else {
      setZoom(uiRef.current?.imageZoom ?? 'fit')
    }
    restoredScrollRef.current = false
    void workbenchApi
      .readImage(path)
      .then((image) => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(
          new Blob([decodeBase64(image.base64)], { type: image.mime }),
        )
        setLoaded({ url: objectUrl, mime: image.mime, size: image.size })
      })
      .catch((caught: unknown) => {
        if (cancelled) return
        setLoading(false)
        setError(errorMessage(caught))
      })
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [path, reloadToken, dispatch, paneId])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const measure = () => setViewport({ width: stage.clientWidth, height: stage.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [loaded])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage || !loaded || !natural || restoredScrollRef.current) return
    const savedTop = uiRef.current?.imageScrollTop ?? 0
    const savedLeft = uiRef.current?.imageScrollLeft ?? 0
    const frame = requestAnimationFrame(() => {
      stage.scrollTop = savedTop
      stage.scrollLeft = savedLeft
      restoredScrollRef.current = true
    })
    return () => cancelAnimationFrame(frame)
  }, [loaded, natural, viewport.width, viewport.height])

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
      if (!event.ctrlKey || !natural) return
      event.preventDefault()
      event.stopPropagation()
      const rect = stage.getBoundingClientRect()
      const activeZoom = zoomRef.current
      const oldScale = activeZoom === 'fit'
        ? Math.min(
            1,
            Math.max(0.05, (viewport.width - 40) / natural.width),
            Math.max(0.05, (viewport.height - 40) / natural.height),
          )
        : activeZoom
      const factor = Math.pow(1.002, -event.deltaY)
      const next = Math.min(8, Math.max(0.05, oldScale * factor))
      const ratio = next / oldScale
      const localX = stage.scrollLeft + (event.clientX - rect.left)
      const localY = stage.scrollTop + (event.clientY - rect.top)
      applyZoom(next, oldScale)
      requestAnimationFrame(() => {
        stage.scrollLeft = localX * ratio - (event.clientX - rect.left)
        stage.scrollTop = localY * ratio - (event.clientY - rect.top)
      })
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.key !== '0') return
      if (!hoverRef.current && !stage.contains(document.activeElement)) return
      event.preventDefault()
      const liveFit = natural
        ? Math.min(
            1,
            Math.max(0.05, (viewport.width - 40) / natural.width),
            Math.max(0.05, (viewport.height - 40) / natural.height),
          )
        : 1
      applyZoom('fit', liveFit)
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
      const stage = stageRef.current
      if (stage && restoredScrollRef.current) {
        dispatch({
          type: 'updatePaneUi',
          paneId,
          patch: {
            imageScrollTop: Math.max(0, Math.round(stage.scrollTop)),
            imageScrollLeft: Math.max(0, Math.round(stage.scrollLeft)),
          },
        })
      }
    },
    [dispatch, paneId],
  )

  if (!path) {
    return (
      <div className="placeholder-panel">
        <AlertTriangle size={22} />
        <p>这个图片窗口没有关联文件。</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="placeholder-panel" data-testid="image-error">
        <AlertTriangle size={23} color="#ee8c8c" aria-hidden="true" />
        <h3>无法显示这个图片</h3>
        <p className="error-text">{error}</p>
        <button
          type="button"
          className="primary-button"
          onClick={() => setReloadToken((token) => token + 1)}
        >
          <RefreshCw size={13} /> 重新读取
        </button>
      </div>
    )
  }

  if (!loaded) {
    return (
      <div className="placeholder-panel compact" data-testid="image-loading">
        <LoaderCircle size={21} className="spin" aria-hidden="true" />
        <p>正在读取图片…</p>
      </div>
    )
  }

  const fitScale = natural && viewport.width > 0 && viewport.height > 0
    ? Math.min(
        1,
        Math.max(0.05, (viewport.width - 40) / natural.width),
        Math.max(0.05, (viewport.height - 40) / natural.height),
      )
    : 1
  const scale = zoom === 'fit' ? fitScale : zoom
  const zoomBy = (factor: number) => {
    applyZoom(scale * factor, fitScale)
  }
  const name = path.split('/').pop() || path

  return (
    <div className="image-shell" data-testid="image-shell" data-readonly="true">
      <div className="editor-toolbar image-toolbar">
        <div className="editor-file-meta">
          <span className="editor-file-name">{name}</span>
          <span className="editor-file-path" title={path}>{path}</span>
        </div>
        <span className="image-meta" data-testid="image-meta">
          {natural ? `${natural.width} × ${natural.height} · ` : ''}
          {formatBytes(loaded.size)} · {loaded.mime.replace('image/', '').toUpperCase()}
        </span>
        <DefaultAppButton path={path} />
        <div className="image-zoom-controls" role="group" aria-label="图片缩放">
          <button
            type="button"
            className="image-control-button"
            title="缩小"
            aria-label="缩小图片"
            data-testid="image-zoom-out"
            disabled={loading}
            onClick={() => zoomBy(0.8)}
          >
            <ZoomOut size={14} />
          </button>
          <span className="image-zoom-label" data-testid="image-zoom-label" aria-live="polite">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            className="image-control-button"
            title="放大"
            aria-label="放大图片"
            data-testid="image-zoom-in"
            disabled={loading}
            onClick={() => zoomBy(1.25)}
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className={`image-control-text ${zoom === 'fit' ? 'is-active' : ''}`}
            title="适应窗口"
            aria-pressed={zoom === 'fit'}
            disabled={loading}
            onClick={() => applyZoom('fit', fitScale)}
          >
            适应
          </button>
          <button
            type="button"
            className={`image-control-text ${zoom === 1 ? 'is-active' : ''}`}
            title="原始大小 100%"
            aria-pressed={zoom === 1}
            disabled={loading}
            onClick={() => applyZoom(1, fitScale)}
          >
            1:1
          </button>
        </div>
      </div>
      {zoomHud && (
        <div className="viewer-zoom-hud" data-testid="image-zoom-hud" role="status" key={zoomHud.id}>
          {zoomHud.label}
        </div>
      )}
      <div
        className="image-stage"
        ref={stageRef}
        data-testid="image-stage"
        onScroll={(event) => {
          if (!restoredScrollRef.current) return
          const node = event.currentTarget
          if (saveScrollTimerRef.current) clearTimeout(saveScrollTimerRef.current)
          saveScrollTimerRef.current = setTimeout(() => {
            dispatch({
              type: 'updatePaneUi',
              paneId,
              patch: {
                imageScrollTop: Math.max(0, Math.round(node.scrollTop)),
                imageScrollLeft: Math.max(0, Math.round(node.scrollLeft)),
              },
            })
          }, 160)
        }}
      >
        <div className="image-stage-inner">
          <img
            className="image-content"
            src={loaded.url}
            alt={name}
            draggable={false}
            data-testid="image-content"
            style={
              natural
                ? {
                    width: `${Math.max(1, Math.round(natural.width * scale))}px`,
                    height: `${Math.max(1, Math.round(natural.height * scale))}px`,
                  }
                : undefined
            }
            onLoad={(event) => {
              setNatural({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              })
              setLoading(false)
            }}
            onError={() => {
              setLoading(false)
              setError('图片解码失败，文件可能已损坏或格式不受当前浏览器支持。')
            }}
          />
          {loading && (
            <span className="image-stage-loading" aria-hidden="true">
              <LoaderCircle size={18} className="spin" /> 正在解码图片…
            </span>
          )}
        </div>
      </div>
    </div>
  )
})
