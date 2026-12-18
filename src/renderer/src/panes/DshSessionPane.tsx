import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, LoaderCircle, RefreshCw } from 'lucide-react'
import { useWorkbench } from '../components/WorkbenchContext'
import { DshConnectPlaceholder } from './DshConnectPlaceholder'
import {
  dshEmbedScript,
  installDshStorageReloadScript,
  READ_CURRENT_DSH_SESSION,
  selectDshSessionScript,
} from './dshEmbed'

interface DshWebview extends HTMLElement {
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>
  reload(): void
  getURL(): string
  getTitle(): string
}

export function DshSessionPane() {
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

    const onDomReady = () => {
      void (async () => {
        if (disposed) return
        try {
          await webview.executeJavaScript(dshEmbedScript('session'))
        } catch {
          // DSH may still be rendering its frame; the script retries itself.
        }
        try {
          const current = (await webview.executeJavaScript(READ_CURRENT_DSH_SESSION)) as string | null
          const target = sessionIdRef.current
          if (target && current !== target) {
            await webview.executeJavaScript(selectDshSessionScript(target))
            return
          }
          if (!target && current) dispatch({ type: 'setDshSession', sessionId: current })
          await webview.executeJavaScript(installDshStorageReloadScript())
        } catch {
          // Synchronization is best-effort; DSH itself remains usable.
        }
        if (!disposed) setLoadState('ready')
      })()
    }
    const onStartLoading = () => {
      if (!disposed) {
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
        setError(detail.errorDescription ?? 'DSH 页面加载失败')
      }
    }

    webview.addEventListener('dom-ready', onDomReady)
    webview.addEventListener('did-start-loading', onStartLoading)
    webview.addEventListener('did-finish-load', onFinish)
    webview.addEventListener('did-fail-load', onFail)
    return () => {
      disposed = true
      webview.removeEventListener('dom-ready', onDomReady)
      webview.removeEventListener('did-start-loading', onStartLoading)
      webview.removeEventListener('did-finish-load', onFinish)
      webview.removeEventListener('did-fail-load', onFail)
    }
  }, [dshUrl, dispatch])

  // Fallback for the (unlikely) case where storage events do not cross two
  // webview guests: when the shared selection changes, make the displayed
  // DSH session follow it explicitly.
  useEffect(() => {
    if (loadState !== 'ready' || !state.dsh.sessionId) return
    const webview = webviewRef.current
    if (!webview) return
    let cancelled = false
    void (async () => {
      try {
        const current = (await webview.executeJavaScript(READ_CURRENT_DSH_SESSION)) as string | null
        if (cancelled || current === state.dsh.sessionId) return
        await webview.executeJavaScript(selectDshSessionScript(state.dsh.sessionId as string))
      } catch {
        // A reload may already be in progress.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [state.dsh.sessionId, loadState])

  if (!dshUrl) {
    return (
      <DshConnectPlaceholder detail="连接一个正在运行的 DSH Web 地址后，这个窗格会复用 DSH 的会话页面。" />
    )
  }

  return (
    <div className="dsh-pane" data-dsh-role="session" data-dsh-load-state={loadState}>
      <webview
        ref={(element) => {
          webviewRef.current = element as DshWebview | null
        }}
        className="dsh-webview"
        src={dshUrl}
        partition="persist:dsh-workbench"
        data-testid="dsh-session-webview"
      />
      {loadState === 'loading' && (
        <div className="dsh-loading-pill" role="status">
          <LoaderCircle size={12} className="spin" aria-hidden="true" /> 正在加载 DSH 会话…
        </div>
      )}
      {loadState === 'failed' && (
        <div className="dsh-error-overlay" role="alert">
          <AlertTriangle size={22} aria-hidden="true" />
          <h3>DSH 页面没有加载成功</h3>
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
