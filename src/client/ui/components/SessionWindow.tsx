import { LoaderCircle, TriangleAlert } from 'lucide-react'
import type { AppInstance } from '../../../shared/types'
import { useWorkbench } from './WorkbenchContext'

/**
 * Each Session window owns its own DSH SessionProvider. The actual transcript,
 * composer, streaming state, approvals and tools all come from DSH's public
 * `conversation.content` factory, the same way its own sidebar chat tab does.
 */
export function SessionWindow({ app }: { app: AppInstance }) {
  const { controller, renderSession, SessionProvider } = useWorkbench()
  const reference = controller.getSessionReference(app.id)

  if (!SessionProvider || !renderSession) {
    return (
      <div className="window-placeholder" role="alert">
        <TriangleAlert size={22} />
        <strong>无法挂载 DSH 会话视图</strong>
        <p>当前 DSH 版本没有向主面板提供会话作用域。</p>
      </div>
    )
  }

  if (!reference) {
    return (
      <div className="window-placeholder" role="status">
        <LoaderCircle size={18} className="spin" />
        <strong>正在接管会话…</strong>
        <p>{app.sessionId}</p>
      </div>
    )
  }

  const Provider = SessionProvider
  return (
    <Provider session={reference}>
      <div
        className="aws-session-window"
        data-testid="workbench-session-window"
        data-session-id={app.sessionId}
      >
        {renderSession({})}
      </div>
    </Provider>
  )
}
