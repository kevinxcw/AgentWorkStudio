import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  Cookie,
  ExternalLink,
  Globe2,
  History,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
} from 'lucide-react'
import type { AppInstance } from '../../../shared/types'
import {
  browserAddressMessage,
  parseBrowserAddress,
} from '../../../shared/browserAddress'
import type {
  BrowserDialogState,
  BrowserStreamEvent,
  BrowserViewState,
} from '../../../shared/browser'
import { errorMessage, streamBrowser, workbenchApi } from '../../api'
import { useWorkbench } from '../components/WorkbenchContext'
import { BrowserDataDialog, type BrowserDataTab } from '../components/BrowserDataDialog'
import { BrowserSurface, type BrowserSurfaceHandle } from './BrowserSurface'

function BrowserPaneFrame({
  appId,
  paneId,
}: {
  appId: string
  paneId: string
}) {
  const { state, dispatch } = useWorkbench()
  const app = state.apps[appId]
  if (!app || app.kind !== 'browser') {
    return (
      <div className="placeholder-panel" role="alert">
        <AlertTriangle size={22} aria-hidden="true" />
        <p>浏览器窗口缺少有效身份。</p>
      </div>
    )
  }
  return (
    <BrowserContent
      key={appId}
      app={app}
      paneId={paneId}
      dispatch={dispatch}
    />
  )
}

/**
 * A workbench window over an independent Microsoft Edge/Chromium process.
 *
 * DSH's own WebView lease is deliberately not used: DSH keeps its partitions
 * ephemeral and does not expose persistent sessions or a form-fill channel.
 * This pane receives JPEG frames and sends input over the authenticated
 * workbench Host route. The browser therefore never links DSH's Electron
 * settings and can keep its own local profile across DSH restarts.
 */
export function BrowserPane({ appId, paneId }: { appId: string; paneId: string }) {
  return <BrowserPaneFrame appId={appId} paneId={paneId} />
}

function BrowserContent({
  app,
  paneId,
  dispatch,
}: {
  app: AppInstance
  paneId: string
  dispatch: ReturnType<typeof useWorkbench>['dispatch']
}) {
  const currentUrlRef = useRef(app.browserUrl ?? '')
  const viewRef = useRef<BrowserViewState | null>(null)
  const surfaceRef = useRef<BrowserSurfaceHandle | null>(null)
  const [view, setView] = useState<BrowserViewState | null>(null)
  const [currentUrl, setCurrentUrl] = useState(currentUrlRef.current)
  const [draft, setDraft] = useState<string | null>(null)
  const [addressError, setAddressError] = useState<string | null>(null)
  const [supportError, setSupportError] = useState<string | null>(null)
  const [streamError, setStreamError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [handoffError, setHandoffError] = useState<string | null>(null)
  const [epoch, setEpoch] = useState(0)
  const [dataTab, setDataTab] = useState<BrowserDataTab | null>(null)

  const applyState = useCallback((next: BrowserViewState): void => {
    viewRef.current = next
    setView(next)
    if (next.url && next.url !== currentUrlRef.current) {
      currentUrlRef.current = next.url
      setCurrentUrl(next.url)
      setDraft(null)
      setAddressError(null)
      setHandoffError(null)
      dispatch({ type: 'setBrowserUrl', paneId, url: next.url })
    }
  }, [dispatch, paneId])

  useEffect(() => {
    const controller = new AbortController()
    let disposed = false
    setSupportError(null)
    setStreamError(null)
    setActionError(null)
    setAddressError(null)

    void (async () => {
      try {
        const opened = await workbenchApi.browserOpen({
          paneId,
          ...(currentUrlRef.current ? { url: currentUrlRef.current } : {}),
          width: 1024,
          height: 720,
        })
        if (disposed || controller.signal.aborted) return
        applyState(opened)
        if (opened.status === 'failed') {
          setSupportError(opened.error ?? '本地浏览器引擎不可用。')
          return
        }
        await streamBrowser(paneId, controller.signal, (event: BrowserStreamEvent) => {
          if (disposed) return
          if (event.type === 'state') applyState(event.state)
          else if (event.type === 'frame') surfaceRef.current?.pushFrame(event.frame)
          else if (event.type === 'popup') {
            dispatch({ type: 'createWindow', spec: { kind: 'browser', url: event.url } })
          }
        })
      } catch (problem) {
        if (disposed || controller.signal.aborted) return
        if (!viewRef.current) setSupportError(errorMessage(problem))
        else setStreamError(errorMessage(problem))
      }
    })()

    return () => {
      disposed = true
      controller.abort()
    }
    // `view` is intentionally read only to choose an error surface; changing
    // it must not recreate the engine connection or the stream.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyState, dispatch, epoch, paneId])

  const navigateTo = useCallback((url: string): void => {
    setActionError(null)
    setAddressError(null)
    setDraft(null)
    void workbenchApi.browserNavigate(paneId, url).catch((problem: unknown) => {
      setActionError(errorMessage(problem))
    })
  }, [paneId])

  const submitAddress = (): void => {
    const parsed = parseBrowserAddress(draft ?? currentUrl, window.location.origin)
    if (!parsed.ok) {
      setAddressError(browserAddressMessage(parsed.reason))
      return
    }
    navigateTo(parsed.url)
  }

  const reload = (): void => {
    if (!currentUrl) return
    setActionError(null)
    void workbenchApi.browserReload(paneId).catch((problem: unknown) => {
      setActionError(errorMessage(problem))
    })
  }

  const goBack = (): void => {
    setActionError(null)
    void workbenchApi.browserBack(paneId).catch((problem: unknown) => {
      setActionError(errorMessage(problem))
    })
  }

  const goForward = (): void => {
    setActionError(null)
    void workbenchApi.browserForward(paneId).catch((problem: unknown) => {
      setActionError(errorMessage(problem))
    })
  }

  const retryEngine = (): void => {
    viewRef.current = null
    setView(null)
    setEpoch((value) => value + 1)
  }

  const reconnectStream = (): void => {
    setStreamError(null)
    setEpoch((value) => value + 1)
  }

  const handOff = (target: 'edge' | 'default'): void => {
    const url = currentUrlRef.current
    if (!url) return
    setHandoffError(null)
    void workbenchApi.openBrowserUrl(url, target).catch((problem: unknown) => {
      setHandoffError(errorMessage(problem))
    })
  }

  const loading = Boolean(view?.loading)
  const ready = view?.status === 'ready'
  const statusText = supportError
    ? '本地浏览器不可用'
    : !view
      ? '正在启动本地浏览器…'
      : view.status === 'failed'
        ? '本地浏览器引擎已停止'
        : streamError
          ? '画面流已断开'
          : actionError
            ? '浏览器操作失败'
            : view.error
              ? '网页加载失败'
              : view.loading
                ? '正在载入…'
                : view.title || (currentUrl ? '已载入' : '起始页')
  const addressText = draft ?? currentUrl
  const showStart = Boolean(view && view.status === 'ready' && !view.error && !currentUrl && !view.dialog)
  const dataOverlay = dataTab !== null

  return (
    <div className="browser-pane" data-testid="browser-pane">
      <form
        className="browser-toolbar"
        onSubmit={(event) => {
          event.preventDefault()
          submitAddress()
        }}
      >
        <button
          type="button"
          className="browser-tool"
          aria-label="后退"
          title="后退"
          disabled={!ready || !view?.canGoBack}
          onClick={goBack}
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="browser-tool"
          aria-label="前进"
          title="前进"
          disabled={!ready || !view?.canGoForward}
          onClick={goForward}
        >
          <ChevronRight size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="browser-tool"
          aria-label="重新载入"
          title="重新载入"
          disabled={!ready || !currentUrl}
          onClick={reload}
        >
          <RefreshCw size={14} aria-hidden="true" />
        </button>
        <div className="browser-address-box">
          <Globe2 size={14} aria-hidden="true" />
          <input
            className="browser-address"
            aria-label="网址"
            placeholder="输入网址，例如 example.com"
            value={addressText}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            onChange={(event) => {
              setDraft(event.target.value)
              setAddressError(null)
            }}
            data-testid="browser-address"
          />
          {loading && <LoaderCircle size={13} className="spin" aria-hidden="true" />}
          <button type="submit" className="browser-go" aria-label="打开网址" title="打开网址">
            <CornerDownLeft size={14} aria-hidden="true" />
          </button>
        </div>
        <button
          type="button"
          className="browser-data-button"
          aria-label="浏览历史"
          title="浏览历史"
          onClick={() => setDataTab('history')}
          disabled={!ready}
        >
          <History size={14} aria-hidden="true" />
          <span>历史</span>
        </button>
        <button
          type="button"
          className="browser-data-button"
          aria-label="本地密码"
          title="本地密码与填充"
          onClick={() => setDataTab('passwords')}
          disabled={!ready}
        >
          <KeyRound size={14} aria-hidden="true" />
          <span>密码</span>
        </button>
        <button
          type="button"
          className="browser-data-button"
          aria-label="Cookie 与站点数据"
          title="Cookie 与站点数据"
          onClick={() => setDataTab('cookies')}
          disabled={!ready}
        >
          <Cookie size={14} aria-hidden="true" />
          <span>站点数据</span>
        </button>
        <button
          type="button"
          className="browser-handoff"
          aria-label="用日常 Edge 打开当前网址"
          title="交给日常 Microsoft Edge：使用它自己的账号与设置"
          disabled={!currentUrl}
          onClick={() => handOff('edge')}
          data-testid="browser-open-edge"
        >
          <ExternalLink size={13} aria-hidden="true" />
          <span>在 Edge 打开</span>
        </button>
      </form>

      {addressError && (
        <div className="browser-banner browser-banner-error" role="alert" data-testid="browser-address-error">
          {addressError}
        </div>
      )}
      {handoffError && (
        <div className="browser-banner browser-banner-error" role="alert">
          <span>{handoffError}</span>
          <button type="button" className="browser-banner-action" onClick={() => handOff('default')}>
            用默认浏览器打开
          </button>
        </div>
      )}
      {actionError && (
        <div className="browser-banner browser-banner-error" role="alert">
          {actionError}
        </div>
      )}

      <div className="browser-viewport" aria-busy={loading}>
        <BrowserSurface
          ref={surfaceRef}
          paneId={paneId}
          title={view?.title ?? ''}
          ready={Boolean(ready && !streamError)}
          onInputError={setActionError}
        />

        {view?.dialog && (
          <BrowserNativeDialog
            key={`${view.dialog.type}:${view.dialog.message}`}
            paneId={paneId}
            dialog={view.dialog}
          />
        )}

        {!view && !supportError && (
          <div className="browser-overlay" role="status">
            <LoaderCircle size={18} className="spin" aria-hidden="true" />
            <p>正在启动本地浏览器…</p>
          </div>
        )}

        {supportError && (
          <div className="browser-overlay browser-overlay-error" role="alert">
            <AlertTriangle size={24} aria-hidden="true" />
            <strong>无法打开本地浏览器</strong>
            <p>{supportError}</p>
            <div className="browser-overlay-actions">
              <button type="button" className="browser-overlay-action" onClick={() => setEpoch((value) => value + 1)}>
                <RotateCcw size={13} aria-hidden="true" /> 重试
              </button>
              {currentUrl && (
                <button type="button" className="browser-overlay-action" onClick={() => handOff('default')}>
                  <ExternalLink size={13} aria-hidden="true" /> 用系统浏览器打开
                </button>
              )}
            </div>
          </div>
        )}

        {view?.status === 'failed' && !supportError && (
          <div className="browser-overlay browser-overlay-error" role="alert">
            <AlertTriangle size={24} aria-hidden="true" />
            <strong>本地浏览器引擎已停止</strong>
            <p>{view.error || '页面已关闭。'}</p>
            <div className="browser-overlay-actions">
              <button type="button" className="browser-overlay-action" onClick={retryEngine}>
                <RotateCcw size={13} aria-hidden="true" /> 重新启动
              </button>
              {currentUrl && (
                <button type="button" className="browser-overlay-action" onClick={() => handOff('edge')}>
                  <ExternalLink size={13} aria-hidden="true" /> 在 Edge 打开
                </button>
              )}
            </div>
          </div>
        )}

        {streamError && view?.status !== 'failed' && (
          <div className="browser-overlay browser-overlay-error" role="alert">
            <AlertTriangle size={24} aria-hidden="true" />
            <strong>本地浏览器画面流已断开</strong>
            <p>{streamError}</p>
            <div className="browser-overlay-actions">
              <button type="button" className="browser-overlay-action" onClick={reconnectStream}>
                <RotateCcw size={13} aria-hidden="true" /> 重新连接
              </button>
            </div>
          </div>
        )}

        {view?.status === 'ready' && view.error && !streamError && (
          <div className="browser-overlay browser-overlay-error" role="alert">
            <AlertTriangle size={24} aria-hidden="true" />
            <strong>网页无法加载</strong>
            <p>{view.error}</p>
            <div className="browser-overlay-actions">
              <button type="button" className="browser-overlay-action" onClick={reload}>
                <RotateCcw size={13} aria-hidden="true" /> 重新载入
              </button>
              {currentUrl && (
                <button type="button" className="browser-overlay-action" onClick={() => handOff('edge')}>
                  <ExternalLink size={13} aria-hidden="true" /> 在 Edge 打开
                </button>
              )}
            </div>
          </div>
        )}

        {showStart && !streamError && (
          <div className="browser-start" data-testid="browser-start">
            <div className="browser-start-mark" aria-hidden="true">
              <Globe2 size={32} strokeWidth={1.35} />
            </div>
            <h3>本地浏览器</h3>
            <p>在上方输入 HTTP(S) 网址开始浏览。</p>
            <p className="browser-start-note">
              画面由本机独立的 Microsoft Edge 引擎渲染，使用工作台自己的持久配置。
              Cookie、历史与加密密码库保存在本地，不读取你日常 Edge 账号的数据；密码需由这里选择填充。
            </p>
          </div>
        )}

        {dataOverlay && dataTab && (
          <BrowserDataDialog
            paneId={paneId}
            currentUrl={currentUrl}
            initialTab={dataTab}
            onClose={() => setDataTab(null)}
            onNavigate={navigateTo}
          />
        )}
      </div>

      <footer className="browser-statusbar">
        <span
          className={`browser-status-dot ${
            supportError || view?.status === 'failed' || view?.error || streamError
              ? 'is-error'
              : loading || !view || !ready
                ? 'is-busy'
                : 'is-ready'
          }`}
          aria-hidden="true"
        />
        <span className="browser-status-text">{statusText}</span>
        <span className="browser-status-spacer" />
        <span
          className="browser-isolation-note"
          title="由 Workbench Host 启动独立的 Edge 引擎，使用工作台自己的本地 profile。不读取 Edge 日常账号的 Cookie 或密码库。"
        >
          {view?.engine || '本地引擎'} · 本地配置
        </span>
      </footer>
    </div>
  )
}

function BrowserNativeDialog({
  paneId,
  dialog,
}: {
  paneId: string
  dialog: BrowserDialogState
}) {
  const [promptText, setPromptText] = useState(dialog.defaultPrompt ?? '')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const answer = (accept: boolean): void => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    const action = accept
      ? workbenchApi.browserDialog(paneId, true, dialog.type === 'prompt' ? promptText : undefined)
      : workbenchApi.browserDialog(paneId, false, undefined)
    void action.catch((error: unknown) => {
      setProblem(errorMessage(error))
    }).finally(() => { setBusy(false) })
  }

  return (
    <div className="browser-native-dialog-layer" role="presentation">
      <section className="browser-native-dialog" role="alertdialog" aria-modal="true" aria-label="网页对话框">
        <strong>{dialog.type === 'beforeunload' ? '要离开这个网页吗？' : '网页提示'}</strong>
        <p>{dialog.message || '当前页面要求确认。'}</p>
        {dialog.type === 'prompt' && (
          <input
            className="browser-native-dialog-input"
            value={promptText}
            onChange={(event) => setPromptText(event.target.value)}
            autoFocus
          />
        )}
        {problem && <span className="browser-native-dialog-error" role="alert">{problem}</span>}
        <div className="browser-native-dialog-actions">
          {dialog.type !== 'alert' && (
            <button type="button" onClick={() => answer(false)} disabled={busy}>
              {dialog.type === 'beforeunload' ? '留在此页' : '取消'}
            </button>
          )}
          <button type="button" className="browser-data-primary" onClick={() => answer(true)} disabled={busy}>
            {dialog.type === 'beforeunload' ? '离开页面' : '确定'}
          </button>
        </div>
      </section>
    </div>
  )
}
