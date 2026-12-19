import { useMemo, useSyncExternalStore } from 'react'
import { LoaderCircle, LogOut, PanelsTopLeft, Plus, RefreshCw, TriangleAlert, X } from 'lucide-react'
import { SESSION_SLOT } from '../constants'
import type { WorkbenchController } from '../workbenchController'
import { workbenchApi } from '../api'
import { collectPaneIds } from './state/layout'
import { isDocumentDirty } from './state/workbench'
import { WorkbenchContext, type WorkbenchContextValue } from './components/WorkbenchContext'
import { PageSurface } from './components/PageSurface'

export interface WorkbenchPanelProps {
  controller: WorkbenchController
  /** The exact standard/props face DSH gave this `main` slot occupant. */
  dsh: any
}

function pageLabel(page: { name: string; layout: any }, state: WorkbenchContextValue['state'], sessions: any): string {
  for (const paneId of collectPaneIds(page.layout)) {
    const app = state.panes[paneId] ? state.apps[state.panes[paneId].appId] : undefined
    if (app?.kind === 'session' && app.sessionId) {
      const summary = sessions?.byId?.[app.sessionId]
      const title = summary?.displayTitle ?? summary?.title
      if (typeof title === 'string' && title.trim()) return title.trim()
    }
    if (app?.kind === 'dsh-page' && app.title) return app.title
  }
  return page.name
}

function terminalPaneIdsInPage(state: WorkbenchContextValue['state'], pageId: string): string[] {
  const page = state.pages.find((candidate) => candidate.id === pageId)
  if (!page) return []
  return collectPaneIds(page.layout).filter((paneId) => {
    const app = state.panes[paneId] ? state.apps[state.panes[paneId].appId] : undefined
    return app?.kind === 'terminal'
  })
}

function dirtyDocumentNamesInPage(state: WorkbenchContextValue['state'], pageId: string): string[] {
  const page = state.pages.find((candidate) => candidate.id === pageId)
  if (!page) return []
  const names = new Set<string>()
  for (const paneId of collectPaneIds(page.layout)) {
    const app = state.panes[paneId] ? state.apps[state.panes[paneId].appId] : undefined
    if (app?.kind !== 'editor' || !app.filePath) continue
    const document = state.documents[app.filePath]
    if (document && isDocumentDirty(document)) names.add(document.name)
  }
  return [...names]
}

export function WorkbenchPanel({ controller, dsh }: WorkbenchPanelProps) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const useSessions = dsh?.useSessions
  const useTheme = dsh?.useTheme
  const sessions = typeof useSessions === 'function' ? useSessions((value: any) => value) : undefined
  const theme = typeof useTheme === 'function' ? useTheme((value: any) => value) : undefined
  const state = snapshot.state
  const contextValue = useMemo<WorkbenchContextValue | null>(() => {
    if (!state) return null
    const renderSlot = dsh?.renderSlot
    return {
      state,
      dispatch: controller.dispatch,
      controller,
      sessions,
      theme,
      SessionProvider: dsh?.SessionProvider,
      renderSession:
        typeof renderSlot === 'function'
          ? (owner?: Record<string, unknown>) => renderSlot(SESSION_SLOT, owner ?? {})
          : undefined,
    }
  }, [controller, dsh, sessions, state, theme])

  if (snapshot.booting) {
    return (
      <div className="aws-root" data-testid="agent-work-studio-booting">
        <div className="plugin-boot">
          <LoaderCircle size={18} className="spin" aria-hidden="true" />
          <span>正在加载工作台…</span>
        </div>
      </div>
    )
  }

  if (!state || !contextValue) {
    return (
      <div className="aws-root">
        <div className="plugin-boot plugin-boot-error" role="alert">
          <TriangleAlert size={24} aria-hidden="true" />
          <strong>工作台没有启动成功</strong>
          <p>{snapshot.bootError ?? '无法读取工作台状态。'}</p>
          <button className="primary-button" type="button" onClick={() => controller.retryBoot()}>
            <RefreshCw size={13} /> 重试
          </button>
        </div>
      </div>
    )
  }

  const activePage = state.pages.find((page) => page.id === state.activePageId) ?? state.pages[0]

  const renamePage = (pageId: string, current: string) => {
    const next = window.prompt('窗口名称', current)
    if (next && next.trim()) controller.dispatch({ type: 'renamePage', pageId, name: next })
  }

  const closeWindow = (pageId: string) => {
    if (state.pages.length <= 1) return
    const dirty = dirtyDocumentNamesInPage(state, pageId)
    if (dirty.length > 0) {
      const message = `下列文档有未保存的修改：\n${dirty.join('、')}\n关闭窗口会丢弃这些修改。确定关闭吗？`
      if (!window.confirm(message)) return
    }
    for (const paneId of terminalPaneIdsInPage(state, pageId)) {
      void workbenchApi.ptyKill(paneId).catch(() => undefined)
    }
    controller.dispatch({ type: 'deletePage', pageId })
  }

  const saveTitle = snapshot.saveError
    ? `保存失败：${snapshot.saveError}`
    : snapshot.saving
      ? '正在保存工作台状态'
      : '工作台窗口与布局会自动保存'

  return (
    <WorkbenchContext.Provider value={contextValue}>
      <div className="aws-root" data-testid="agent-work-studio-panel" data-workbench-mode="on">
        <div className="home-workspace">
          <header className="home-pagebar workbench-topbar">
            <div className="workbench-brand" title="工作台模式">
              <PanelsTopLeft size={16} aria-hidden="true" />
              <span>工作台</span>
            </div>
            <nav className="page-tabs" aria-label="工作台窗口" data-testid="page-tabs">
              {state.pages.map((page) => {
                const selected = page.id === activePage.id
                const label = pageLabel(page, state, sessions)
                return (
                  <div
                    className={`page-tab-shell ${selected ? 'is-active' : ''}`}
                    data-window-id={page.id}
                    key={page.id}
                  >
                    <button
                      className="page-tab"
                      type="button"
                      aria-current={selected ? 'page' : undefined}
                      aria-label={`${label}${selected ? '，当前窗口' : ''}`}
                      title="单击切换窗口，双击重命名"
                      data-testid={`page-tab-${page.id}`}
                      onClick={() => controller.dispatch({ type: 'setActivePage', pageId: page.id })}
                      onDoubleClick={() => renamePage(page.id, page.name)}
                    >
                      {label}
                    </button>
                    <button
                      className="page-tab-close"
                      type="button"
                      aria-label={`关闭窗口：${label}`}
                      title={state.pages.length <= 1 ? '至少保留一个窗口' : '关闭窗口'}
                      disabled={state.pages.length <= 1}
                      data-testid={`close-window-${page.id}`}
                      onClick={() => closeWindow(page.id)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                )
              })}
            </nav>
            <button
              className="window-add-button"
              type="button"
              aria-label="新建窗口"
              title="新建一个文件窗口"
              data-testid="add-page-button"
              onClick={() => controller.dispatch({ type: 'addPage' })}
            >
              <Plus size={14} />
              <span>新窗口</span>
            </button>
            <span className="topbar-spacer" />
            <span className="home-pagehint" title={state.workspaceRoot}>
              根目录 · {state.workspaceRoot}
            </span>
            <span
              className={`plugin-save-state ${snapshot.saveError ? 'is-error' : ''}`}
              title={saveTitle}
              aria-live="polite"
            >
              {snapshot.saveError ? '保存失败' : snapshot.saving ? '保存中…' : '已保存'}
            </span>
            <button
              className="exit-workbench-button"
              type="button"
              aria-label="退出工作台模式"
              title="退出工作台模式"
              data-testid="exit-workbench-mode"
              onClick={() => controller.setModeEnabled(false)}
            >
              <LogOut size={13} aria-hidden="true" />
              <span>退出模式</span>
            </button>
          </header>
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
