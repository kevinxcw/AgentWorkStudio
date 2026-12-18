import {
  AlertTriangle,
  LoaderCircle,
  MessageSquareText,
  Plug,
  RefreshCw,
  Settings,
  Sparkles,
} from 'lucide-react'
import type { DshBundleInfo } from '../../../shared/types'
import { useWorkbench } from './WorkbenchContext'

function notableBundles(bundles: DshBundleInfo[]): DshBundleInfo[] {
  return bundles
    .filter((bundle) => bundle.enabled || bundle.installed || bundle.optional)
    .sort((a, b) => {
      if (a.installed !== b.installed) return a.installed ? -1 : 1
      if (a.enabled !== b.enabled) return a.enabled ? -1 : 1
      return a.title.localeCompare(b.title, 'zh-CN')
    })
}

function whenText(time: number): string {
  if (!time) return ''
  const date = new Date(time)
  return `${date.getMonth() + 1}/${date.getDate()} ${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`
}

/** Global navigation for the user-level Workbench: sessions, plugins and skills are all window sources. */
export function AppSidebar() {
  const { dispatch, catalog, catalogLoading, catalogError, refreshCatalog, dshConnection, openDshDialog } =
    useWorkbench()
  const activeWindow = catalog?.bundles.length ? catalog.bundles : []
  const bundles = notableBundles(activeWindow)
  const sessions = catalog?.sessions ?? []
  const skills = catalog?.skills ?? []
  const connected = dshConnection.phase === 'connected'

  return (
    <aside className="app-sidebar" data-testid="app-sidebar" aria-label="工作台导航">
      <div className="sidebar-scroll">
        <section className="sidebar-section" aria-labelledby="sidebar-sessions-title">
          <div className="sidebar-section-head">
            <div className="sidebar-section-name">
              <MessageSquareText size={13} aria-hidden="true" />
              <h2 id="sidebar-sessions-title">会话</h2>
              <span className="sidebar-count" data-testid="session-count">
                {sessions.length}
              </span>
            </div>
            <button
              type="button"
              className="sidebar-refresh"
              aria-label="刷新 DSH 会话、插件与技能"
              title="刷新 DSH 会话、插件与技能"
              data-testid="refresh-catalog"
              onClick={refreshCatalog}
              disabled={catalogLoading}
            >
              <RefreshCw size={12} className={catalogLoading ? 'spin' : ''} />
            </button>
          </div>
          {!connected && (
            <p className="sidebar-note">
              {dshConnection.phase === 'starting' || dshConnection.phase === 'checking'
                ? '正在连接 DSH…'
                : '连接 DSH 后显示真实会话。'}
            </p>
          )}
          {connected && catalogError && (
            <div className="sidebar-error" role="alert">
              <AlertTriangle size={13} aria-hidden="true" />
              <span>{catalogError}</span>
            </div>
          )}
          {connected && !catalog && catalogLoading && (
            <div className="sidebar-note">
              <LoaderCircle size={12} className="spin" aria-hidden="true" /> 正在读取 DSH 状态…
            </div>
          )}
          {connected && catalog && sessions.length === 0 && (
            <p className="sidebar-note">这个 DSH Host 还没有会话。</p>
          )}
          <div className="sidebar-list" role="list" aria-label="DSH 会话列表">
            {sessions.map((session) => (
              <button
                key={session.sessionId}
                type="button"
                className="sidebar-item session-item"
                data-testid={`session-item-${session.sessionId}`}
                title={`${session.title}${session.cwd ? `\n${session.cwd}` : ''}`}
                onClick={() =>
                  dispatch({
                    type: 'openSessionWindow',
                    sessionId: session.sessionId,
                    title: session.title,
                  })
                }
              >
                <span className={`item-state ${session.running ? 'is-running' : ''}`} aria-hidden="true" />
                <span className="sidebar-item-copy">
                  <span className="sidebar-item-title">{session.title}</span>
                  <span className="sidebar-item-meta">
                    {session.running ? '运行中' : session.blank ? '空白会话' : whenText(session.updatedAt)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="sidebar-section" aria-labelledby="sidebar-plugins-title">
          <div className="sidebar-section-head">
            <div className="sidebar-section-name">
              <Plug size={13} aria-hidden="true" />
              <h2 id="sidebar-plugins-title">插件</h2>
              <span className="sidebar-count" data-testid="plugin-count">
                {catalog?.plugins.filter((plugin) => plugin.active).length ?? 0}
              </span>
            </div>
          </div>
          {connected && catalog && bundles.length === 0 && (
            <p className="sidebar-note">这个 DSH Host 没有可管理的插件包。</p>
          )}
          <div className="sidebar-list" role="list" aria-label="DSH 插件列表">
            {bundles.map((bundle) => (
              <button
                key={bundle.name}
                type="button"
                className="sidebar-item plugin-item"
                data-testid={`plugin-item-${bundle.name}`}
                title={`${bundle.title}\n${bundle.name}`}
                onClick={() =>
                  dispatch({ type: 'openPluginWindow', name: bundle.name, title: bundle.title })
                }
              >
                <span className={`item-state ${bundle.enabled ? 'is-enabled' : ''}`} aria-hidden="true" />
                <span className="sidebar-item-copy">
                  <span className="sidebar-item-title">{bundle.title}</span>
                  <span className="sidebar-item-meta">
                    {bundle.enabled ? '已激活' : '已停用'}
                    {bundle.installed ? ' · 已安装' : ''}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="sidebar-section" aria-labelledby="sidebar-skills-title">
          <div className="sidebar-section-head">
            <div className="sidebar-section-name">
              <Sparkles size={13} aria-hidden="true" />
              <h2 id="sidebar-skills-title">技能</h2>
              <span className="sidebar-count" data-testid="skill-count">
                {skills.length}
              </span>
            </div>
          </div>
          {connected && catalog && skills.length === 0 && (
            <p className="sidebar-note">当前 DSH 会话组合没有可调用的技能。</p>
          )}
          <div className="sidebar-list" role="list" aria-label="DSH 可用技能列表">
            {skills.map((skill) => (
              <button
                key={skill.name}
                type="button"
                className="sidebar-item skill-item"
                data-testid={`skill-item-${skill.name}`}
                title={skill.description}
                onClick={() =>
                  dispatch({ type: 'openSkillWindow', name: skill.name, title: `/${skill.name}` })
                }
              >
                <Sparkles size={12} strokeWidth={1.7} aria-hidden="true" />
                <span className="sidebar-item-copy">
                  <span className="sidebar-item-title">/{skill.name}</span>
                  {skill.description && <span className="sidebar-item-meta">{skill.description}</span>}
                </span>
              </button>
            ))}
          </div>
        </section>
      </div>

      <div className="sidebar-footer">
        <button
          type="button"
          className="sidebar-settings-button"
          onClick={openDshDialog}
          data-testid="sidebar-settings-button"
        >
          <Settings size={15} aria-hidden="true" />
          <span>设置</span>
          <span className={`settings-connection-dot ${connected ? 'is-connected' : ''}`} aria-hidden="true" />
        </button>
        <p className="sidebar-footnote">
          {connected ? '状态来自同一个 DSH Host' : 'DSH Host 未连接'}
        </p>
      </div>
    </aside>
  )
}
