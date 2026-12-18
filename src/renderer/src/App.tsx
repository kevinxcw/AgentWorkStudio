import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch } from 'react'
import { LoaderCircle, TriangleAlert } from 'lucide-react'
import type {
  DshCatalog,
  DshProbeKind,
  DshRuntimeStatus,
  WorkbenchState,
} from '../../shared/types'
import { TopBar } from './components/TopBar'
import { AppSidebar } from './components/AppSidebar'
import { WindowSurface } from './components/WindowSurface'
import { DshDialog } from './components/DshDialog'
import {
  WorkbenchContext,
  type DshConnectionInfo,
  type WorkbenchContextValue,
} from './components/WorkbenchContext'
import {
  baseName,
  createInitialState,
  fromPersistedState,
  isDocumentDirty,
  isValidPersistedState,
  toPersistedState,
  workbenchReducer,
  type WorkbenchAction,
} from './state/workbench'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

type DshHealth =
  | { url: null; kind: 'idle' }
  | { url: string; kind: 'checking' | DshProbeKind; message?: string }

export default function App() {
  const [state, setState] = useState<WorkbenchState | null>(null)
  const [booting, setBooting] = useState(true)
  const [bootError, setBootError] = useState<string | null>(null)
  const [envDshUrl, setEnvDshUrl] = useState<string | null>(null)
  const [dshDialogOpen, setDshDialogOpen] = useState(false)
  const [dshHealth, setDshHealth] = useState<DshHealth>({ url: null, kind: 'idle' })
  const [dshRuntime, setDshRuntime] = useState<DshRuntimeStatus>({
    state: 'stopped',
    url: null,
    message: null,
    pid: null,
  })
  const [dshRuntimeLoaded, setDshRuntimeLoaded] = useState(false)
  const [dshControlError, setDshControlError] = useState<string | null>(null)
  const [catalog, setCatalog] = useState<DshCatalog | null>(null)
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const latestStateRef = useRef<WorkbenchState | null>(null)
  latestStateRef.current = state
  const refreshedRootRef = useRef<string | null>(null)
  const autoStartAttemptedRef = useRef(false)
  const catalogRequestRef = useRef(0)

  const dispatch = useCallback<Dispatch<WorkbenchAction>>((action) => {
    setState((previous) => {
      if (action.type === 'hydrate') return action.state
      return previous ? workbenchReducer(previous, action) : previous
    })
  }, [])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const bootstrap = await window.workbench.workspace.bootstrap()
        // The app is user-level: a normal launch always starts at the user's
        // home folder. WORKBENCH_WORKSPACE is an isolated dev/test override.
        const root = bootstrap.defaultRoot
        const saved = await window.workbench.state.load()
        await window.workbench.workspace.setRoot(root)
        const restorable =
          isValidPersistedState(saved) &&
          saved.workspaceRoot === root &&
          Array.isArray((saved as { windows?: unknown }).windows)
        const next = restorable
          ? fromPersistedState(saved)
          : createInitialState(root, {
              url: saved?.dsh?.url ?? null,
              sessionId: null,
              source: saved?.dsh?.source ?? (saved?.dsh?.url ? 'manual' : null),
              autoStart: saved?.dsh?.autoStart !== false,
            })
        if (!alive) return
        document.documentElement.dataset.platform = bootstrap.platform
        setEnvDshUrl(bootstrap.dshUrl)
        setState(next)
        setBootError(null)
      } catch (error) {
        if (alive) setBootError(messageOf(error))
      } finally {
        if (alive) setBooting(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  const effectiveDshUrl = envDshUrl || state?.dsh.url || null
  const hasState = state !== null

  useEffect(() => {
    let alive = true
    const applyRuntime = (status: DshRuntimeStatus) => {
      if (!alive) return
      setDshRuntime(status)
      const current = latestStateRef.current
      if (status.state === 'running' && status.url) {
        setDshControlError(null)
        setDshHealth({ url: status.url, kind: 'ready' })
        dispatch({
          type: 'setDshUrl',
          url: status.url,
          source: 'managed',
          preserveSession: current?.dsh.source === 'managed',
        })
      } else if (status.state === 'stopped') {
        if (current?.dsh.source === 'managed') dispatch({ type: 'setDshUrl', url: null })
      } else if (status.state === 'error') {
        if (current?.dsh.source === 'managed') dispatch({ type: 'setDshUrl', url: null })
        setDshHealth({ url: null, kind: 'idle' })
      }
    }
    const unsubscribe = window.workbench.dsh.onStatus(applyRuntime)
    void window.workbench.dsh
      .getStatus()
      .then((status) => {
        if (!alive) return
        setDshRuntime(status)
        if (status.state === 'running') applyRuntime(status)
        setDshRuntimeLoaded(true)
      })
      .catch((error: unknown) => {
        if (!alive) return
        setDshControlError(messageOf(error))
        setDshRuntimeLoaded(true)
      })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [dispatch])

  const startManagedDsh = useCallback(async (): Promise<DshRuntimeStatus | null> => {
    setDshControlError(null)
    try {
      return await window.workbench.dsh.start()
    } catch (error) {
      setDshControlError(messageOf(error))
      return null
    }
  }, [])

  useEffect(() => {
    if (booting || !hasState) return
    if (dshRuntime.state === 'starting' || dshRuntime.state === 'running') return
    if (!effectiveDshUrl) {
      setDshHealth({ url: null, kind: 'idle' })
      return
    }
    let cancelled = false
    const url = effectiveDshUrl
    setDshHealth({ url, kind: 'checking' })
    void window.workbench.dsh
      .probe(url)
      .then((result) => {
        if (!cancelled) {
          setDshHealth({
            url,
            kind: result.kind,
            ...(result.message ? { message: result.message } : {}),
          })
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setDshHealth({ url, kind: 'unavailable', message: messageOf(error) })
      })
    return () => {
      cancelled = true
    }
  }, [booting, hasState, effectiveDshUrl, dshRuntime.state])

  useEffect(() => {
    if (booting || !dshRuntimeLoaded || autoStartAttemptedRef.current) return
    const current = latestStateRef.current
    if (!current) return
    autoStartAttemptedRef.current = true
    if (envDshUrl) return
    const url = current.dsh.url
    const autoStart = current.dsh.autoStart !== false
    let stopped = false

    if (!url) {
      if (!autoStart) return
      void (async () => {
        try {
          const results = await window.workbench.dsh.detect(null)
          if (stopped) return
          const latest = latestStateRef.current
          if (!latest || latest.dsh.url || latest.dsh.autoStart === false) return
          const ready = results.find((result) => result.kind === 'ready')
          if (ready) {
            setDshHealth({ url: ready.url, kind: 'ready' })
            dispatch({ type: 'setDshUrl', url: ready.url, source: 'manual' })
            return
          }
        } catch {
          // Detection is optional; starting our own managed Host is the fallback.
        }
        if (!stopped) await startManagedDsh()
      })()
      return () => {
        stopped = true
      }
    }

    if (current.dsh.source === 'managed' && autoStart) {
      void window.workbench.dsh
        .probe(url)
        .then((result) => {
          if (stopped || (result.kind !== 'unavailable' && result.kind !== 'not-dsh')) return
          const latest = latestStateRef.current
          if (
            !latest ||
            latest.dsh.url !== url ||
            latest.dsh.source !== 'managed' ||
            latest.dsh.autoStart === false
          ) {
            return
          }
          void startManagedDsh()
        })
        .catch(() => {})
      return () => {
        stopped = true
      }
    }
  }, [booting, dshRuntimeLoaded, envDshUrl, dispatch, startManagedDsh])

  const dshConnection = useMemo<DshConnectionInfo>(() => {
    if (dshRuntime.state === 'starting') {
      return {
        phase: 'starting',
        url: null,
        source: 'managed',
        message: dshControlError ?? dshRuntime.message ?? '正在启动本机 DSH Web…',
      }
    }
    if (dshRuntime.state === 'running' && dshRuntime.url) {
      return {
        phase: 'connected',
        url: dshRuntime.url,
        source: 'managed',
        message: dshRuntime.message,
      }
    }
    if (dshRuntime.state === 'error' && (!effectiveDshUrl || state?.dsh.source === 'managed')) {
      return {
        phase: 'error',
        url: null,
        source: 'managed',
        message: dshControlError ?? dshRuntime.message ?? 'DSH Web 启动失败。',
      }
    }
    if (!effectiveDshUrl) {
      if (dshControlError) return { phase: 'error', url: null, source: 'managed', message: dshControlError }
      return { phase: 'idle', url: null, source: null, message: null }
    }
    const source = envDshUrl ? 'env' : (state?.dsh.source ?? 'manual')
    if (dshHealth.kind === 'idle' || dshHealth.url !== effectiveDshUrl || dshHealth.kind === 'checking') {
      return { phase: 'checking', url: effectiveDshUrl, source, message: '正在检测 DSH 连接…' }
    }
    if (dshHealth.kind === 'ready') return { phase: 'connected', url: effectiveDshUrl, source, message: null }
    if (dshHealth.kind === 'needs-auth') {
      return {
        phase: 'needs-auth',
        url: effectiveDshUrl,
        source,
        message: dshHealth.message ?? 'DSH Web 需要登录。',
      }
    }
    return {
      phase: 'offline',
      url: effectiveDshUrl,
      source,
      message: dshHealth.message ?? '无法连接到 DSH Web。',
    }
  }, [dshRuntime, dshControlError, effectiveDshUrl, envDshUrl, state, dshHealth])

  const catalogConnected = dshConnection.phase === 'connected'

  const refreshCatalog = useCallback(() => {
    if (!effectiveDshUrl || !catalogConnected) return
    const requestId = ++catalogRequestRef.current
    setCatalogLoading(true)
    void window.workbench.dsh
      .catalog(effectiveDshUrl)
      .then((next) => {
        if (catalogRequestRef.current !== requestId) return
        setCatalog(next)
        setCatalogError(null)
      })
      .catch((error: unknown) => {
        if (catalogRequestRef.current !== requestId) return
        setCatalogError(messageOf(error))
      })
      .finally(() => {
        if (catalogRequestRef.current === requestId) setCatalogLoading(false)
      })
  }, [effectiveDshUrl, catalogConnected])

  useEffect(() => {
    if (!catalogConnected) {
      catalogRequestRef.current += 1
      setCatalog(null)
      setCatalogError(null)
      setCatalogLoading(false)
      return
    }
    refreshCatalog()
    const timer = window.setInterval(refreshCatalog, 6_000)
    return () => window.clearInterval(timer)
  }, [catalogConnected, effectiveDshUrl, refreshCatalog])

  useEffect(() => {
    if (!state) return
    const snapshot = toPersistedState(state)
    const timer = window.setTimeout(() => {
      void window.workbench.state.save(snapshot).catch((error: unknown) => {
        console.error('Could not save workbench state:', messageOf(error))
      })
    }, 320)
    return () => window.clearTimeout(timer)
  }, [state])

  useEffect(() => {
    const onBeforeUnload = () => {
      const latest = latestStateRef.current
      if (latest) void window.workbench.state.save(toPersistedState(latest))
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  useEffect(() => {
    if (!state?.workspaceRoot || refreshedRootRef.current === state.workspaceRoot) return
    refreshedRootRef.current = state.workspaceRoot
    const candidates = Object.values(state.documents).filter(
      (document) => document.status === 'ready' && !isDocumentDirty(document),
    )
    void (async () => {
      for (const document of candidates) {
        try {
          const result = await window.workbench.workspace.readFile(document.path)
          dispatch({ type: 'docRefresh', path: document.path, content: result.content })
        } catch {
          // Keep a restored buffer if the file moved or is unreadable.
        }
      }
    })()
  }, [state?.workspaceRoot, booting, dispatch])

  useEffect(() => {
    if (!state) return
    if (state.workspaceRoot) document.title = `Agent Work Studio — ${baseName(state.workspaceRoot) || state.workspaceRoot}`
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !dshDialogOpen && state.activeWindowId === 'home' && state.expandedPaneId) {
        event.preventDefault()
        dispatch({ type: 'collapseExpanded' })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [state, dshDialogOpen, dispatch])

  const openDshDialog = useCallback(() => setDshDialogOpen(true), [])

  const contextValue = useMemo<WorkbenchContextValue | null>(() => {
    if (!state) return null
    return {
      state,
      dispatch,
      dshUrl: effectiveDshUrl,
      dshConnection,
      catalog,
      catalogLoading,
      catalogError,
      refreshCatalog,
      openDshDialog,
    }
  }, [
    state,
    dispatch,
    effectiveDshUrl,
    dshConnection,
    catalog,
    catalogLoading,
    catalogError,
    refreshCatalog,
    openDshDialog,
  ])

  if (booting) {
    return (
      <div className="boot-screen" data-testid="boot-screen">
        <div className="boot-mark">A</div>
        <LoaderCircle size={20} className="spin" aria-hidden="true" />
        <p>正在打开工作台…</p>
      </div>
    )
  }

  if (bootError || !state || !contextValue) {
    return (
      <div className="boot-screen boot-error" role="alert">
        <TriangleAlert size={28} aria-hidden="true" />
        <h1>工作台无法启动</h1>
        <p>{bootError ?? '没有载入到可用的工作台状态。'}</p>
        <button className="primary-button" type="button" onClick={() => window.location.reload()}>
          重试
        </button>
      </div>
    )
  }

  return (
    <WorkbenchContext.Provider value={contextValue}>
      <div className="app-shell" data-testid="app-shell">
        <TopBar />
        <div className="shell-body">
          <AppSidebar />
          <main className="workspace-area" aria-label="工作台窗口画布">
            {state.windows.map((item) => (
              <WindowSurface key={item.id} item={item} active={item.id === state.activeWindowId} />
            ))}
          </main>
        </div>
        {dshDialogOpen && <DshDialog onClose={() => setDshDialogOpen(false)} />}
      </div>
    </WorkbenchContext.Provider>
  )
}
