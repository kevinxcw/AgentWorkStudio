import { memo, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  ExternalLink,
  FileCode2,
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
  safeBrowserUrl,
} from '../../../shared/browserAddress'
import {
  browserCredentialOrigin,
  type BrowserCredentialSummary,
} from '../../../shared/browserData'
import { isHtmlPath } from '../../../shared/fileKinds'
import { parentDirectory } from '../../../shared/paths'
import { errorMessage, workbenchApi } from '../../api'
import { useWorkbench, useWorkbenchState } from '../components/WorkbenchContext'
import { BrowserDataDialog, type BrowserDataTab } from '../components/BrowserDataDialog'
import { baseName } from '../state/workbench'
import { subscribeHtmlPreviewRefresh } from '../state/htmlPreviewRefresh'

interface DesktopBrowserReservation {
  lease: string
  partition: string
}

interface DesktopBrowserBridge {
  acquire(workspace: string): Promise<DesktopBrowserReservation>
  release(lease: string): Promise<void>
  onOpenRequested(lease: string, listener: (url: string) => void): () => void
}

interface BrowserWebview extends HTMLElement {
  loadURL(url: string): Promise<void>
  getURL(): string
  getTitle(): string
  canGoBack(): boolean
  canGoForward(): boolean
  goBack(): void
  goForward(): void
  reload(): void
  isLoading(): boolean
  executeJavaScript?<T = unknown>(code: string, userGesture?: boolean): Promise<T>
}

interface BrowserGuestEvent extends Event {
  isMainFrame?: boolean
  errorCode?: number
  errorDescription?: string
  title?: string
}

/**
 * DSH Desktop's approved guest bridge. It gives an isolated, process-local
 * partition and lets the main process enforce the final navigation policy.
 * It is intentionally narrower than Electron's webview or Node APIs.
 */
function desktopBrowserBridge(): DesktopBrowserBridge | undefined {
  const carrier = (globalThis as typeof globalThis & {
    dshDesktop?: { protocolVersion?: number; browser?: DesktopBrowserBridge }
  }).dshDesktop
  return carrier?.protocolVersion === 1 ? carrier.browser : undefined
}

const START_ERROR =
  '此浏览器窗口需要 DSH Desktop 自带的隔离 WebView 桥。当前环境没有兼容的桥；可在默认浏览器中打开网址。'

function loadFailureText(event: BrowserGuestEvent): string {
  if (typeof event.errorCode === 'number' && typeof event.errorDescription === 'string') {
    return `网页加载失败（${event.errorCode}）：${event.errorDescription}`
  }
  return '网页加载失败。请检查网络后重试。'
}

function isAborted(error: unknown): boolean {
  const message = errorMessage(error)
  return message.includes('ERR_ABORTED') || message.includes('(-3)')
}

/**
 * A workbench window over DSH Desktop's sandboxed webview guest lease.
 *
 * The embedded browser deliberately uses DSH's ephemeral partition. It never
 * imports the system browser's profile, cookies or password store. Pages can
 * be handed to the default browser by URL, where that browser's own password
 * manager remains responsible for autofill and the user's consent.
 *
 * A browser app with `htmlPath` is the local HTML preview mode: it asks the
 * Host for a scoped loopback URL instead of restoring a remote browserUrl,
 * hides the address bar/history/password tools, and adds source editing plus
 * a default-browser handoff for the saved local file.
 */
export const BrowserPane = memo(function BrowserPane({
  appId,
  paneId,
  pageId,
}: {
  appId: string
  paneId: string
  pageId: string
}) {
  const { dispatch } = useWorkbench()
  const app = useWorkbenchState((state) => state.apps[appId])
  const workspaceRoot = useWorkbenchState((state) => state.workspaceRoot)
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
      pageId={pageId}
      workspaceRoot={workspaceRoot}
      dispatch={dispatch}
    />
  )
})

function BrowserContent({
  app,
  paneId,
  pageId,
  workspaceRoot,
  dispatch,
}: {
  app: AppInstance
  paneId: string
  pageId: string
  workspaceRoot: string
  dispatch: ReturnType<typeof useWorkbench>['dispatch']
}) {
  const previewPath = app.htmlPath
  const initialUrl = previewPath ? '' : app.browserUrl ?? ''
  const guestHostRef = useRef<HTMLDivElement>(null)
  const webviewRef = useRef<BrowserWebview | null>(null)
  const readyRef = useRef(false)
  const currentUrlRef = useRef(initialUrl)
  const pendingUrlRef = useRef<string | undefined>(initialUrl || undefined)
  const [assignment] = useState(() => ({
    epoch: 0,
    initialUrl,
    workspaceKey: `cwd:${workspaceRoot}`,
  }))
  const [epoch, setEpoch] = useState(assignment.epoch)
  const [currentUrl, setCurrentUrl] = useState(assignment.initialUrl)
  const [draft, setDraft] = useState<string | null>(null)
  const [pageTitle, setPageTitle] = useState('')
  const [phase, setPhase] = useState<'starting' | 'ready' | 'failed'>('starting')
  const [supportError, setSupportError] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [addressError, setAddressError] = useState<string | null>(null)
  const [handoffError, setHandoffError] = useState<string | null>(null)
  const [loading, setLoading] = useState(Boolean(assignment.initialUrl) || Boolean(previewPath))
  const [previewReloadTick, setPreviewReloadTick] = useState(0)
  const [canGoBack, setCanGoBack] = useState(false)
  const [canGoForward, setCanGoForward] = useState(false)
  const [dataTab, setDataTab] = useState<BrowserDataTab | null>(null)
  const currentVisitIdRef = useRef<string | undefined>(undefined)
  const currentVisitUrlRef = useRef('')
  const visitSequenceRef = useRef(0)

  useEffect(() => {
    const bridge = desktopBrowserBridge()
    if (!bridge) {
      setPhase('failed')
      setSupportError(START_ERROR)
      setLoading(false)
      return
    }
    let disposed = false
    let lease: string | undefined
    let unsubscribeOpen: (() => void) | undefined
    let webview: BrowserWebview | undefined

    setPhase('starting')
    setSupportError(null)
    setLoadError(null)
    if (!pendingUrlRef.current && currentUrlRef.current) {
      pendingUrlRef.current = currentUrlRef.current
    }
    if (pendingUrlRef.current) setLoading(true)

    const observeUrl = (raw: string | undefined): void => {
      const safe = safeBrowserUrl(raw)
      if (!safe) return
      currentUrlRef.current = safe
      setCurrentUrl(safe)
      setDraft(null)
      setAddressError(null)
      if (!previewPath) dispatch({ type: 'setBrowserUrl', paneId, url: safe })
    }

    const updateNavigation = (): void => {
      if (!webview || disposed) return
      try {
        setCanGoBack(Boolean(webview.canGoBack()))
        setCanGoForward(Boolean(webview.canGoForward()))
      } catch {
        // Navigation APIs are briefly unavailable while a guest is destroyed.
      }
    }

    const updateTitle = (event?: BrowserGuestEvent): void => {
      if (!webview || disposed) return
      try {
        const observed = typeof event?.title === 'string' && event.title ? event.title : webview.getTitle()
        setPageTitle(observed || '')
        const id = currentVisitIdRef.current
        if (id && observed && currentVisitUrlRef.current === safeBrowserUrl(webview.getURL())) {
          void workbenchApi.browserHistoryTitle(id, observed).catch(() => undefined)
        }
      } catch {
        // The guest may have been destroyed between the event and this handler.
      }
    }

    const loadInGuest = (target: string): void => {
      if (!webview || disposed || !readyRef.current) {
        pendingUrlRef.current = target
        return
      }
      pendingUrlRef.current = undefined
      setLoadError(null)
      setLoading(true)
      void webview.loadURL(target).catch((error: unknown) => {
        if (disposed || isAborted(error)) return
        setLoading(false)
        setLoadError(errorMessage(error))
      })
    }

    const onDomReady = (): void => {
      if (disposed || !webview) return
      readyRef.current = true
      setPhase('ready')
      updateNavigation()
      const pending = pendingUrlRef.current
      if (pending) loadInGuest(pending)
      else setLoading(false)
    }

    const onStartNavigation = (event: Event): void => {
      const navigation = event as BrowserGuestEvent
      if (navigation.isMainFrame === false) return
      // A title event before the next committed navigation must not rename the
      // previous page's history entry.
      visitSequenceRef.current += 1
      currentVisitIdRef.current = undefined
      setLoading(true)
      setLoadError(null)
    }

    const syncObservedPage = (): void => {
      if (!webview || disposed) return
      try {
        observeUrl(webview.getURL())
        updateTitle()
        updateNavigation()
      } catch {
        // A guest can disappear while its final navigation event is dispatched.
      }
    }

    const reportHistoryVisit = (): void => {
      if (!webview || disposed) return
      if (previewPath) return
      try {
        const url = safeBrowserUrl(webview.getURL())
        if (!url) return
        const title = webview.getTitle() || ''
        const sequence = ++visitSequenceRef.current
        currentVisitIdRef.current = undefined
        currentVisitUrlRef.current = url
        void workbenchApi.browserHistoryVisit(url, title).then((entry) => {
          if (disposed || visitSequenceRef.current !== sequence) return undefined
          currentVisitIdRef.current = entry.id
          const latest = webview?.getTitle() || ''
          if (latest && latest !== title) {
            return workbenchApi.browserHistoryTitle(entry.id, latest).catch(() => undefined)
          }
          return undefined
        }).catch(() => undefined)
      } catch {
        // History is useful but must never keep a page from loading.
      }
    }

    const onNavigate = (): void => {
      if (!webview || disposed) return
      try {
        observeUrl(webview.getURL())
        currentVisitIdRef.current = undefined
        reportHistoryVisit()
        updateTitle()
        updateNavigation()
      } catch {
        // A guest can disappear while its final navigation event is dispatched.
      }
    }

    const onNavigateInPage = (event: Event): void => {
      if ((event as BrowserGuestEvent).isMainFrame === false) return
      onNavigate()
    }

    const onStopLoading = (): void => {
      if (disposed) return
      setLoading(false)
      syncObservedPage()
    }

    const onFailLoad = (event: Event): void => {
      const failure = event as BrowserGuestEvent
      if (failure.isMainFrame === false || failure.errorCode === -3) return
      setLoading(false)
      setLoadError(loadFailureText(failure))
    }

    const onFailure = (event: Event): void => {
      if (disposed) return
      const failure = event as BrowserGuestEvent
      const message = `网页进程意外退出${failure.errorDescription ? `：${failure.errorDescription}` : ''}。`
      setLoading(false)
      setLoadError(message)
    }

    const createGuest = async (): Promise<void> => {
      let reservation: DesktopBrowserReservation
      try {
        reservation = await bridge.acquire(assignment.workspaceKey)
      } catch (error) {
        if (!disposed) {
          setPhase('failed')
          setSupportError(`无法创建隔离浏览器会话：${errorMessage(error)}`)
          setLoading(false)
        }
        return
      }
      if (disposed) {
        void bridge.release(reservation.lease).catch(() => undefined)
        return
      }
      lease = reservation.lease
      const host = guestHostRef.current
      if (!host) {
        void bridge.release(reservation.lease).catch(() => undefined)
        return
      }
      const element = document.createElement('webview') as BrowserWebview
      webview = element
      webviewRef.current = element
      readyRef.current = false
      element.className = 'browser-webview'
      element.setAttribute('data-aws-browser-frame', 'webview')
      element.setAttribute('name', reservation.lease)
      element.setAttribute('partition', reservation.partition)
      element.setAttribute('allowpopups', '')
      element.setAttribute('src', `about:blank#${reservation.lease}`)
      element.addEventListener('dom-ready', onDomReady)
      element.addEventListener('did-start-navigation', onStartNavigation)
      element.addEventListener('did-navigate', onNavigate)
      element.addEventListener('did-navigate-in-page', onNavigateInPage)
      element.addEventListener('did-start-loading', () => {
        if (!disposed) setLoading(true)
      })
      element.addEventListener('did-stop-loading', onStopLoading)
      element.addEventListener('page-title-updated', (event) => updateTitle(event as BrowserGuestEvent))
      element.addEventListener('did-fail-load', onFailLoad)
      element.addEventListener('render-process-gone', onFailure)
      element.addEventListener('destroyed', onFailure)
      unsubscribeOpen = bridge.onOpenRequested(reservation.lease, (requested) => {
        if (disposed) return
        const safe = safeBrowserUrl(requested)
        if (!safe) return
        if (previewPath) {
          void workbenchApi.resolveHtmlPreviewUrl(safe).then(({ path }) => {
            if (disposed) return
            if (!path) {
              dispatch({
                type: 'createWindow',
                spec: { kind: 'browser', url: safe },
                targetPageId: pageId,
              })
              return
            }
            if (isHtmlPath(path)) {
              dispatch({
                type: 'createWindow',
                spec: {
                  kind: 'browser',
                  htmlPath: path,
                  directory: parentDirectory(path),
                },
                targetPageId: pageId,
              })
            }
          }).catch(() => undefined)
          return
        }
        dispatch({
          type: 'createWindow',
          spec: { kind: 'browser', url: safe },
          targetPageId: pageId,
        })
      })
      host.replaceChildren(element)
    }

    void createGuest()

    return () => {
      disposed = true
      unsubscribeOpen?.()
      webview?.remove()
      webviewRef.current = null
      readyRef.current = false
      if (lease) void bridge.release(lease).catch(() => undefined)
    }
  }, [assignment.workspaceKey, dispatch, epoch, pageId, paneId, previewPath])

  function loadTarget(target: string): void {
    const alreadyThere = currentUrlRef.current === target && readyRef.current
    currentUrlRef.current = target
    setCurrentUrl(target)
    setDraft(null)
    setAddressError(null)
    setLoadError(null)
    setLoading(true)
    if (!readyRef.current || !webviewRef.current) {
      pendingUrlRef.current = target
      return
    }
    if (alreadyThere) {
      try {
        webviewRef.current.reload()
      } catch (error) {
        setLoading(false)
        setLoadError(errorMessage(error))
      }
      return
    }
    pendingUrlRef.current = undefined
    void webviewRef.current.loadURL(target).catch((error: unknown) => {
      if (isAborted(error)) return
      setLoading(false)
      setLoadError(errorMessage(error))
    })
  }

  useEffect(() => {
    if (!previewPath) return
    return subscribeHtmlPreviewRefresh(previewPath, () => {
      setPreviewReloadTick((value) => value + 1)
    })
  }, [previewPath])

  useEffect(() => {
    if (!previewPath) return
    let cancelled = false
    setLoadError(null)
    setHandoffError(null)
    setDraft(null)
    setAddressError(null)
    setLoading(true)
    void workbenchApi.htmlPreviewUrl(previewPath).then(({ url }) => {
      if (cancelled) return
      const safe = safeBrowserUrl(url)
      if (!safe) {
        setLoading(false)
        setLoadError('HTML 预览地址无效。')
        return
      }
      loadTarget(safe)
    }).catch((error: unknown) => {
      if (cancelled) return
      setLoading(false)
      setLoadError(`无法准备 HTML 预览：${errorMessage(error)}`)
    })
    return () => {
      cancelled = true
    }
    // Reloading or focusing the same preview increments previewReloadTick;
    // loadTarget is intentionally read from this render rather than a dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewPath, previewReloadTick, paneId])

  const submitAddress = (): void => {
    const parsed = parseBrowserAddress(draft ?? currentUrl, window.location.origin)
    if (!parsed.ok) {
      setAddressError(browserAddressMessage(parsed.reason))
      return
    }
    loadTarget(parsed.url)
  }

  const reload = (): void => {
    if (previewPath && (!currentUrlRef.current || loadError)) {
      setLoadError(null)
      setLoading(true)
      setPreviewReloadTick((value) => value + 1)
      return
    }
    if (loadError) {
      setEpoch((value) => value + 1)
      return
    }
    if (!currentUrlRef.current) return
    if (!readyRef.current || !webviewRef.current) {
      pendingUrlRef.current = currentUrlRef.current
      return
    }
    setLoadError(null)
    setLoading(true)
    try {
      webviewRef.current.reload()
    } catch (error) {
      setLoading(false)
      setLoadError(errorMessage(error))
    }
  }

  const goBack = (): void => {
    try {
      webviewRef.current?.goBack()
    } catch {
      // history is unavailable until dom-ready
    }
  }

  const goForward = (): void => {
    try {
      webviewRef.current?.goForward()
    } catch {
      // history is unavailable until dom-ready
    }
  }

  const handOff = (target: 'edge' | 'default'): void => {
    setHandoffError(null)
    if (previewPath) {
      if (target !== 'default') return
      const url = currentUrlRef.current
      void workbenchApi.openHtmlPreviewExternal({
        path: previewPath,
        ...(url ? { url } : {}),
      }).catch((error: unknown) => {
        setHandoffError(errorMessage(error))
      })
      return
    }
    const url = currentUrlRef.current
    if (!url) return
    void workbenchApi.openBrowserUrl(url, target).catch((error: unknown) => {
      setHandoffError(errorMessage(error))
    })
  }

  const fillCredential = async (entry: BrowserCredentialSummary): Promise<void> => {
    if (!readyRef.current || !webviewRef.current) throw new Error('当前页面尚未准备好。')
    if (browserCredentialOrigin(currentUrlRef.current) !== entry.origin) {
      throw new Error('当前顶层页面的来源与这条密码记录不一致，已拒绝填充。')
    }
    const webview = webviewRef.current
    if (typeof webview.executeJavaScript !== 'function') {
      throw new Error('当前 DSH Desktop 版本不支持脚本填充；可以在密码面板显示密码后手动输入。')
    }

    let observedOrigin: unknown
    try {
      observedOrigin = await webview.executeJavaScript('location.origin', false)
    } catch {
      throw new Error('无法确认当前页面来源，已拒绝填充。')
    }
    if (observedOrigin !== entry.origin) {
      throw new Error('当前顶层页面的来源已经变化，已拒绝填充。')
    }

    const secret = await workbenchApi.browserPasswordReveal(entry.id)
    if (!secret) throw new Error('找不到这条密码记录。')
    if (secret.origin !== entry.origin) throw new Error('密码记录的来源不一致，已拒绝填充。')
    if (webviewRef.current !== webview || !readyRef.current) throw new Error('页面已经发生变化，请重试。')

    // Only this trusted workbench component asks for the secret, after an
    // explicit click and an origin match. The script fills a normal top-level
    // form and never submits it; the page can still read values in its own
    // inputs, exactly as it can when the user types them.
    const script = `(() => {
      if (location.origin !== ${JSON.stringify(entry.origin)}) return { ok: false, reason: 'origin' };
      const inputs = [...document.querySelectorAll('input')];
      const visible = (input) => {
        const style = getComputedStyle(input);
        const rect = input.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
      };
      const passwordInput = inputs.find((input) => input.type === 'password' && !input.disabled && !input.readOnly && visible(input));
      if (!passwordInput) return { ok: false, reason: 'no-password' };
      const before = inputs.slice(0, inputs.indexOf(passwordInput)).filter((input) =>
        ['text', 'email', 'tel'].includes(input.type) && !input.disabled && !input.readOnly && visible(input));
      let usernameInput = before.find((input) => input.autocomplete === 'username') || before[before.length - 1];
      const username = ${JSON.stringify(secret.username)};
      const setValue = (input, value) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      };
      if (usernameInput && username) setValue(usernameInput, username);
      setValue(passwordInput, ${JSON.stringify(secret.password)});
      passwordInput.focus();
      return { ok: true };
    })()`

    let result: unknown
    try {
      result = await webview.executeJavaScript(script, false)
    } catch {
      // Do not surface an evaluator error here: it can echo the script that
      // contains the password. The user can reveal and type it manually.
      throw new Error('当前页面不允许脚本填充；可以显示密码后手动输入。')
    }
    if (!result || typeof result !== 'object' || (result as { ok?: unknown }).ok !== true) {
      const reason = result && typeof result === 'object' ? (result as { reason?: unknown }).reason : undefined
      if (reason === 'origin') throw new Error('当前顶层页面的来源已经变化，已拒绝填充。')
      if (reason === 'no-password') {
        throw new Error('当前顶层页面没有找到普通的密码输入框；跨域 iframe 或自绘登录框暂不支持。')
      }
      throw new Error('没有找到可以填充的登录表单。')
    }
  }

  const bridgeUnavailable = phase === 'failed'
  const ready = phase === 'ready'
  const addressText = draft ?? currentUrl
  const statusText = bridgeUnavailable
    ? '内嵌浏览器不可用'
    : phase === 'starting'
      ? previewPath ? '正在准备本地 HTML 预览…' : '正在准备隔离浏览器…'
      : loadError
        ? previewPath ? 'HTML 预览加载失败' : '网页加载失败'
        : loading
          ? '正在载入…'
          : previewPath
            ? pageTitle || '本地 HTML 预览'
            : pageTitle || (currentUrl ? '已载入' : '起始页')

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
          disabled={!ready || !canGoBack}
          onClick={goBack}
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="browser-tool"
          aria-label="前进"
          title="前进"
          disabled={!ready || !canGoForward}
          onClick={goForward}
        >
          <ChevronRight size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="browser-tool"
          aria-label="重新载入"
          title={previewPath ? '重新读取磁盘上的 HTML 并刷新预览' : '重新载入'}
          disabled={!ready || (!currentUrl && !previewPath)}
          onClick={reload}
        >
          <RefreshCw size={14} aria-hidden="true" />
        </button>
        {previewPath ? (
          <>
            <div
              className="browser-preview-file"
              title={`${previewPath}\n预览读取磁盘上已保存的内容`}
              data-testid="html-preview-file"
            >
              <Globe2 size={14} aria-hidden="true" />
              <span>{baseName(previewPath)}</span>
            </div>
            <button
              type="button"
              className="browser-data-button"
              aria-label="编辑 HTML 源码"
              title="在工作台编辑器中打开源码；保存后点刷新或再次预览"
              onClick={() => dispatch({ type: 'openFileSource', fromPaneId: paneId, path: previewPath })}
              data-testid="html-preview-edit-source"
            >
              <FileCode2 size={14} aria-hidden="true" />
              <span>编辑源码</span>
            </button>
            <button
              type="button"
              className="browser-handoff"
              aria-label="用默认浏览器打开当前 HTML"
              title="用系统默认浏览器打开当前 HTML 文件；交给浏览器的登录与密码由它自己管理"
              onClick={() => handOff('default')}
              data-testid="browser-open-default"
            >
              <ExternalLink size={13} aria-hidden="true" />
              <span>用默认浏览器打开</span>
            </button>
          </>
        ) : (
          <>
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
              data-testid="browser-history-button"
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
              data-testid="browser-passwords-button"
            >
              <KeyRound size={14} aria-hidden="true" />
              <span>密码</span>
            </button>
            <button
              type="button"
              className="browser-handoff"
              aria-label="用默认浏览器打开当前网址"
              title="把当前网址交给系统默认浏览器；登录与密码由浏览器自己处理"
              disabled={!currentUrl}
              onClick={() => handOff('default')}
              data-testid="browser-open-default"
            >
              <ExternalLink size={13} aria-hidden="true" />
              <span>用默认浏览器打开</span>
            </button>
          </>
        )}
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
            重试
          </button>
        </div>
      )}

      <div className="browser-viewport" aria-busy={loading}>
        <div ref={guestHostRef} className="browser-guest" data-testid="browser-guest" />

        {!bridgeUnavailable && phase === 'starting' && (
          <div className="browser-overlay" role="status">
            <LoaderCircle size={18} className="spin" aria-hidden="true" />
            <p>{previewPath ? '正在准备本地 HTML 预览…' : '正在准备隔离浏览器…'}</p>
          </div>
        )}

        {bridgeUnavailable && (
          <div className="browser-overlay browser-overlay-error" role="alert">
            <AlertTriangle size={24} aria-hidden="true" />
            <strong>无法打开内嵌浏览器</strong>
            <p>{supportError}</p>
            {(currentUrl || previewPath) && (
              <button type="button" className="browser-overlay-action" onClick={() => handOff('default')}>
                <ExternalLink size={13} aria-hidden="true" /> 用默认浏览器打开
              </button>
            )}
          </div>
        )}

        {ready && loadError && (
          <div className="browser-overlay browser-overlay-error" role="alert">
            <AlertTriangle size={24} aria-hidden="true" />
            <strong>网页无法加载</strong>
            <p>{loadError}</p>
            <div className="browser-overlay-actions">
              <button
                type="button"
                className="browser-overlay-action"
                onClick={() => {
                  if (previewPath) reload()
                  else setEpoch((value) => value + 1)
                }}
              >
                <RotateCcw size={13} aria-hidden="true" /> 重试
              </button>
              <button type="button" className="browser-overlay-action" onClick={() => handOff('default')}>
                <ExternalLink size={13} aria-hidden="true" /> 用默认浏览器打开
              </button>
            </div>
          </div>
        )}

        {ready && !loadError && !currentUrl && !previewPath && (
          <div className="browser-start" data-testid="browser-start">
            <div className="browser-start-mark" aria-hidden="true">
              <Globe2 size={32} strokeWidth={1.35} />
            </div>
            <h3>浏览器</h3>
            <p>在上方输入 HTTP(S) 网址开始浏览。</p>
            <p className="browser-start-note">
              网页运行在 DSH 的临时隔离分区；Cookie 不跨 DSH 重启保存，不使用 Edge 的账号或密码。
              可在上方「历史」查看访问记录，在「密码」保存工作台自己的登录并显式填入当前页。
            </p>
          </div>
        )}

        {dataTab && (
          <BrowserDataDialog
            currentUrl={currentUrl}
            initialTab={dataTab}
            onClose={() => setDataTab(null)}
            onNavigate={loadTarget}
            onFillCredential={fillCredential}
          />
        )}
      </div>

      <footer className="browser-statusbar">
        <span
          className={`browser-status-dot ${
            loadError || bridgeUnavailable ? 'is-error' : loading || !ready ? 'is-busy' : 'is-ready'
          }`}
          aria-hidden="true"
        />
        <span className="browser-status-text">{statusText}</span>
        <span className="browser-status-spacer" />
        <span
          className="browser-isolation-note"
          title={
            previewPath
              ? '通过本机回环地址只读提供 HTML 所在目录；页面脚本与网络行为同浏览器，读取的是磁盘上已保存的文件。'
              : '由 DSH Desktop 的浏览器桥分配进程内临时分区；Cookie 与登录状态不来自系统浏览器，也不会保存到工作台。'
          }
        >
          {previewPath ? '本地 HTML 预览 · 读取已保存文件' : 'DSH 隔离会话 · 不共享系统浏览器登录'}
        </span>
      </footer>
    </div>
  )
}
