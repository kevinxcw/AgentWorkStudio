import { Plus } from 'lucide-react'
import type { WorkWindow } from '../../../shared/types'
import { useWorkbench } from './WorkbenchContext'
import { PageSurface } from './PageSurface'
import { DshSessionWindow } from '../panes/DshSessionWindow'
import { DshPluginWindow } from '../panes/DshPluginWindow'
import { DshSkillWindow } from '../panes/DshSkillWindow'

function HomeWorkspace({ active }: { active: boolean }) {
  const { state, dispatch, dshConnection } = useWorkbench()
  const activePage = state.pages.find((page) => page.id === state.activePageId)
  const renamePage = (pageId: string, current: string) => {
    const next = window.prompt('页面名称', current)
    if (next && next.trim()) dispatch({ type: 'renamePage', pageId, name: next })
  }
  return (
    <div className="home-workspace" data-testid="home-workspace">
      <div className="home-pagebar">
        <nav className="page-tabs" aria-label="工作页面" data-testid="page-tabs">
          {state.pages.map((page) => {
            const selected = page.id === activePage?.id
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
        <span className="home-pagehint">用户目录下的文件、编辑与终端</span>
      </div>
      <div className="home-pages">
        {state.pages.map((page) => (
          <PageSurface key={page.id} pageId={page.id} active={active && page.id === state.activePageId} />
        ))}
      </div>
    </div>
  )
}

/** All opened Workbench windows stay mounted; only visibility changes on switch. */
export function WindowSurface({ item, active }: { item: WorkWindow; active: boolean }) {
  const { dshUrl } = useWorkbench()
  let content
  if (item.kind === 'home') content = <HomeWorkspace active={active} />
  else if (item.kind === 'session') {
    content =
      dshUrl ? (
        <DshSessionWindow windowId={item.id} sessionId={item.targetId} dshUrl={dshUrl} />
      ) : (
        <div className="info-window-empty">
          <p>DSH 尚未连接，连接成功后这个窗口会自动加载对应会话。</p>
        </div>
      )
  } else if (item.kind === 'plugin') content = <DshPluginWindow name={item.targetId} />
  else content = <DshSkillWindow name={item.targetId} />

  return (
    <div
      className={`work-window work-window-${item.kind} ${active ? 'is-active' : ''}`}
      data-testid={`work-window-${item.kind}`}
      data-window-id={item.id}
      data-window-kind={item.kind}
      data-window-target={item.targetId}
      aria-hidden={!active}
      inert={!active}
    >
      {content}
    </div>
  )
}
