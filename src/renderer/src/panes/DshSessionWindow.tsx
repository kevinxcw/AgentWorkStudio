import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, LoaderCircle, MessageSquareText, RefreshCw } from 'lucide-react'
import { dshEmbedScript, READ_CURRENT_DSH_SESSION, selectDshSessionScript } from './dshEmbed'

interface DshWebview extends HTMLElement {
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>
  reload(): void
}

function windowUrl(base: string, sessionId: string): string {
  const url = new URL(base)
  url.searchParams.set('workbenchSession', sessionId)
  return url.toString()
}

/**
 * One independent live DSH session window. It is not a snapshot or a cropped
 * list: DSH's own client renders the conversation, runs tools/approvals and
 * loads the Host's plugins. Each window uses a private in-memory partition so
 * its native selection/draft/sidebar state is independent of every other one.
 */
export function DshSessionWindow({
  windowId,
  sessionId,
  dshUrl,
}: {
  windowId: string
  sessionId: string
  dshUrl: string
}) {
  const webviewRef = useRef<DshWebview | null>(null)
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [error, setError] = useState<string | null>(null)
  const targetRef = useRef(sessionId)
  targetRef.current = sessionId

  useEffect(() => {
    const webview = webviewRef.current
    if (!webview) return
    let disposed = false
    let reloaded = false

    const onDomReady = () => {
      void (async () => {
        if (disposed) return
        try {
          await webview.executeJavaScript(dshEmbedScript('session'))
          const current = (await webview.executeJavaScript(READ_CURRENT_DSH_SESSION)) as string | null
          if (current !== targetRef.current && !reloaded) {
            reloaded = true
            await webview.executeJavaScript(selectDshSessionScript(targetRef.current))
            return
          }
          if (!disposed) {
            setLoadState('ready')
            setError(null)
          }
        } catch {
          // DSH can momentarily be mid-navigation while plugins hot-reload.
          if (!disposed) setLoadState('ready')
        }
      })()
    }
    const onStartLoading = () => {
      if (!disposed) setLoadState('loading')
    }
    const onFinish = () => {
      if (!disposed) setLoadState('ready')
    }
    const onFail = (event: Event) => {
      const detail = event as Event & { errorCode?: number; errorDescription?: string; isMainFrame?: boolean }
      if (detail.errorCode === -3 || detail.isMainFrame === false) return
      if (!disposed) {
        setLoadState('failed')
        setError(detail.errorDescription ?? 'DSH 会话窗口加载失败')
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
  }, [dshUrl])

  return (
    <section
      className="dsh-session-window"
      data-testid="dsh-session-window"
      data-session-id={sessionId}
      data-dsh-load-state={loadState}
      aria-label={`DSH 会话 ${sessionId}`}
    >
      <header className="dsh-window-header">
        <span className="dsh-window-kind">
          <MessageSquareText size={14} aria-hidden="true" /> DSH 会话
        </span>
        <code className="dsh-window-id">{sessionId}</code>
      </header>
      <div className="dsh-session-body">
        <webview
          ref={(element) => {
            webviewRef.current = element as DshWebview | null
          }}
          className="dsh-webview"
          src={windowUrl(dshUrl, sessionId)}
          partition={`dsh-win-${windowId}`}
          data-testid="dsh-session-webview"
        />
        {loadState === 'loading' && (
          <div className="dsh-loading-pill" role="status">
            <LoaderCircle size={12} className="spin" aria-hidden="true" /> 正在打开独立 DSH 会话…
          </div>
        )}
        {loadState === 'failed' && (
          <div className="dsh-error-overlay" role="alert">
            <AlertTriangle size={22} aria-hidden="true" />
            <h3>DSH 会话窗口没有加载成功</h3>
            <p>{error}</p>
            <button
              type="button"
              className="primary-button"
              onClick={() => {
                setLoadState('loading')
                webviewRef.current?.reload()
              }}
            >
              <RefreshCw size={13} /> 重试加载
            </button>
          </div>
        )}
      </div>
    </section>
  )
}
