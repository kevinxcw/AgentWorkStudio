import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, LoaderCircle, RefreshCw } from 'lucide-react'
import { useWorkbench } from '../components/WorkbenchContext'
import { DshConnectPlaceholder } from './DshConnectPlaceholder'
import { dshEmbedScript, READ_CURRENT_DSH_SESSION, selectDshSessionScript } from './dshEmbed'

interface DshWebview extends HTMLElement {
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>
  reload(): void
  getURL(): string
  getTitle(): string
}

export function DshSessionsPane() {
  const { state, dispatch, dshUrl } = useWorkbench()
  const webviewRef = useRef<DshWebview | null>(null)
  const sessionIdRef = useRef(state.dsh.sessionId)
  sessionIdRef.current = state.dsh.sessionId
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const webview = webviewRef.current
    if (!webview || !dshUrl) return
    let disposed = false
    let pollTimer: number | null = null

    const stopPolling = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer)
        pollTimer = null
      }
    }

    const startPolling = () => {
      stopPolling()
      pollTimer = window.setInterval(() => {
        if (disposed) return
        void (async () => {
          try {
            const id = (await webview.executeJavaScript(READ_CURRENT_DSH_SESSION)) as string | null
            if (id && id !== sessionIdRef.current) {
              dispatch({ type: 'setDshSession', sessionId: id })
            }
          } catch {
            // The page may be in the middle of its own reload.
          }
        })()
      }, 650)
    }

    const onDomReady = () => {
      void (async () => {
        if (disposed) return
        try {
          await webview.executeJavaScript(dshEmbedScript('sessions'))
        } catch {
          // The injected script retries until DSH's frame is in the DOM.
        }
        try {
          const current = (await webview.executeJavaScript(READ_CURRENT_DSH_SESSION)) as string | null
          const target = sessionIdRef.current
          if (target && current !== target) {
            await webview.executeJavaScript(selectDshSessionScript(target))
            return
          }
          if (current && current !== target) dispatch({ type: 'setDshSession', sessionId: current })
        } catch {
          // Polling below remains the source of truth once the frame is ready.
        }
        if (!disposed) {
          setLoadState('ready')
          setError(null)
          startPolling()
        }
      })()
    }
    const onStartLoading = () => {
      if (!disposed) {
        stopPolling()
        setLoadState('loading')
        setError(null)
      }
    }
    const onFinish = () => {
      if (!disposed) setLoadState('ready')
    }
    const onFail = (event: Event) => {
      const detail = event as Event & { errorCode?: number; errorDescription?: string; isMainFrame?: boolean }
      if (detail.errorCode === -3 || detail.isMainFrame === false) return
      if (!disposed) {
        setLoadState('failed')
        setError(detail.errorDescription ?? 'DSH 会话列表加载失败')
      }
    }

    webview.addEventListener('dom-ready', onDomReady)
    webview.addEventListener('did-start-loading', onStartLoading)
    webview.addEventListener('did-finish-load', onFinish)
    webview.addEventListener('did-fail-load', onFail)
    return () => {
      disposed = true
      stopPolling()
      webview.removeEventListener('dom-ready', onDomReady)
      webview.removeEventListener('did-start-loading', onStartLoading)
      webview.removeEventListener('did-finish-load', onFinish)
      webview.removeEventListener('did-fail-load', onFail)
    }
  }, [dshUrl, dispatch])

  if (!dshUrl) {
    return (
      <DshConnectPlaceholder detail="连接一个正在运行的 DSH Web 地址后，这个窗格会复用 DSH 自己的会话列表。" />
    )
  }

  return (
    <div className="dsh-pane" data-dsh-role="sessions" data-dsh-load-state={loadState}>
      <webview
        ref={(element) => {
          webviewRef.current = element as DshWebview | null
        }}
        className="dsh-webview"
        src={dshUrl}
        partition="persist:dsh-workbench"
        data-testid="dsh-sessions-webview"
      />
      {loadState === 'loading' && (
        <div className="dsh-loading-pill" role="status">
          <LoaderCircle size={12} className="spin" aria-hidden="true" /> 正在加载 DSH 会话列表…
        </div>
      )}
      {loadState === 'failed' && (
        <div className="dsh-error-overlay" role="alert">
          <AlertTriangle size={22} aria-hidden="true" />
          <h3>DSH 会话列表没有加载成功</h3>
          <p>{error}</p>
          <button
            type="button"
            className="primary-button"
            onClick={() => {
              setLoadState('loading')
              setError(null)
              webviewRef.current?.reload()
            }}
          >
            <RefreshCw size={13} /> 重试加载
          </button>
        </div>
      )}
    </div>
  )
}
