import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch } from 'react'
import { LoaderCircle, Plus, RefreshCw, TriangleAlert } from 'lucide-react'
import {
  createInitialState,
  fromPersistedState,
  isValidPersistedState,
  toPersistedState,
  workbenchReducer,
  type WorkbenchAction,
} from './state/workbench'
import { WorkbenchContext } from './components/WorkbenchContext'
import { PageSurface } from './components/PageSurface'
import { workbenchApi } from '../api'
import type { WorkbenchState } from '../../shared/types'
import rawStyles from './styles.css?raw'

const scopedStyles = `.aws-root {\n${rawStyles.replace(':root {', '& {')}\n}\n.aws-root {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  padding-top: var(--dsh-frame-top-clearance, 0px);
  box-sizing: border-box;
}
.aws-root .home-pagehint { overflow: hidden; text-overflow: ellipsis; }
.aws-root .plugin-save-state { display: inline-flex; align-items: center; gap: 5px; font-size: 10.5px; color: var(--faint); white-space: nowrap; }
.aws-root .plugin-save-state.is-error { color: var(--red); }
`

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function WorkbenchPanel() {
  const [state, setState] = useState<WorkbenchState | null>(null)
  const [booting, setBooting] = useState(true)
  const [bootError, setBootError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const stateRef = useRef<WorkbenchState | null>(null)
  stateRef.current = state

  const dispatch = useCallback<Dispatch<WorkbenchAction>>((action) => {
    setState((previous) => (previous ? workbenchReducer(previous, action) : previous))
  }, [])

  const boot = useCallback(async () => {
    setBooting(true)
    setBootError(null)
    try {
      const result = await workbenchApi.bootstrap()
      const restored =
        result.state && result.state.workspaceRoot === result.root && isValidPersistedState(result.state)
          ? fromPersistedState(result.state)
          : createInitialState(result.root)
      setState(restored)
    } catch (error) {
      setBootError(errorMessage(error))
    } finally {
      setBooting(false)
    }
  }, [])

  useEffect(() => {
    void boot()
  }, [boot])

  useEffect(() => {
    if (!state) return
    let disposed = false
    const timer = window.setTimeout(() => {
      setSaving(true)
      void workbenchApi
        .saveState(toPersistedState(state))
        .then(() => {
          if (disposed) return
          setSaveError(null)
        })
        .catch((error: unknown) => {
          if (disposed) return
          setSaveError(errorMessage(error))
        })
        .finally(() => {
          if (!disposed) setSaving(false)
        })
    }, 450)
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [state])

  useEffect(() => {
    return () => {
      const current = stateRef.current
      if (current) void workbenchApi.saveState(toPersistedState(current)).catch(() => undefined)
    }
  }, [])

  useEffect(() => {
    if (!state) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && stateRef.current?.expandedPaneId) {
        dispatch({ type: 'collapseExpanded' })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [dispatch, state !== null])

  const activePage = useMemo(
    () => state?.pages.find((page) => page.id === state.activePageId),
    [state],
  )

  if (booting) {
    return (
      <div className="aws-root">
        <style>{scopedStyles}</style>
        <div className="plugin-boot">
          <LoaderCircle size={18} className="spin" aria-hidden="true" />
          <span>正在加载工作台…</span>
        </div>
      </div>
    )
  }

  if (!state || !activePage) {
    return (
      <div className="aws-root">
        <style>{scopedStyles}</style>
        <div className="plugin-boot plugin-boot-error" role="alert">
          <TriangleAlert size={24} aria-hidden="true" />
          <strong>工作台没有启动成功</strong>
          <p>{bootError ?? '无法读取工作台状态。'}</p>
          <button className="primary-button" type="button" onClick={() => void boot()}>
            <RefreshCw size={13} /> 重试
          </button>
        </div>
      </div>
    )
  }

  const renamePage = (pageId: string, current: string) => {
    const next = window.prompt('页面名称', current)
    if (next && next.trim()) dispatch({ type: 'renamePage', pageId, name: next })
  }

  return (
    <WorkbenchContext.Provider value={{ state, dispatch }}>
      <div className="aws-root" data-testid="agent-work-studio-panel">
        <style>{scopedStyles}</style>
        <div className="home-workspace">
          <div className="home-pagebar">
            <nav className="page-tabs" aria-label="工作页面" data-testid="page-tabs">
              {state.pages.map((page) => {
                const selected = page.id === activePage.id
                return (
                  <button
                    key={page.id}
                    className={`page-tab ${selected ? 'is-active' : ''}`}
                    type="button"
                    aria-current={selected ? 'page' : undefined}
                    aria-label={`${page.name}${selected ? '，当前页面' : ''}`}
                    title="单击切换页面，双击重命名"
                    data-testid={`page-tab-${page.id}`}
                    onClick={() => dispatch({ type: 'setActivePage', pageId: page.id })}
                    onDoubleClick={() => renamePage(page.id, page.name)}
                  >
                    {page.name}
                  </button>
                )
              })}
            </nav>
            <button
              className="icon-button page-add-button"
              aria-label="新建页面"
              title="新建页面"
              data-testid="add-page-button"
              onClick={() => dispatch({ type: 'addPage' })}
            >
              <Plus size={14} />
            </button>
            <span className="topbar-spacer" />
            <span className="home-pagehint" title={state.workspaceRoot}>
              用户目录 · {state.workspaceRoot}
            </span>
            <span
              className={`plugin-save-state ${saveError ? 'is-error' : ''}`}
              title={saveError ?? '工作台画布状态自动保存'}
              aria-live="polite"
            >
              {saveError ? '保存失败' : saving ? '保存中…' : '已保存'}
            </span>
          </div>
          <div className="home-pages">
            {state.pages.map((page) => (
              <PageSurface key={page.id} pageId={page.id} active={page.id === activePage.id} />
            ))}
          </div>
        </div>
      </div>
    </WorkbenchContext.Provider>
  )
}
