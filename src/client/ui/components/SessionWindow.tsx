import { memo, useRef, useSyncExternalStore } from 'react'
import { LoaderCircle, TriangleAlert } from 'lucide-react'
import type { AppInstance } from '../../../shared/types'
import { usePaneEditFocus } from '../runtime/usePaneEditFocus'
import { useWorkbench } from './WorkbenchContext'

/**
 * Each Session window owns its own DSH SessionProvider. The actual transcript,
 * composer, streaming state, approvals and tools all come from DSH's public
 * `conversation.content` factory, the same way its own sidebar chat tab does.
 */
function sameSessionWindow(
  left: { app: AppInstance; paneId: string },
  right: { app: AppInstance; paneId: string },
): boolean {
  return (
    left.paneId === right.paneId
    && left.app.id === right.app.id
    && left.app.sessionId === right.app.sessionId
    && left.app.sessionParentId === right.app.sessionParentId
    && left.app.sessionMode === right.app.sessionMode
  )
}

export const SessionWindow = memo(function SessionWindow({ app, paneId }: { app: AppInstance; paneId: string }) {
  const { controller, renderSession, SessionProvider } = useWorkbench()
  const rootRef = useRef<HTMLDivElement>(null)
  const reference = useSyncExternalStore(
    controller.subscribeSessionReference,
    () => controller.getSessionReference(app.id),
    () => controller.getSessionReference(app.id),
  )
  usePaneEditFocus(paneId, () => {
    const input = rootRef.current?.querySelector<HTMLElement>('[data-composer-input]')
    if (!input || !input.isConnected) return false
    input.focus({ preventScroll: true })
    return document.activeElement === input
  })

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
        ref={rootRef}
        className="aws-session-window"
        data-testid="workbench-session-window"
        data-session-id={app.sessionId}
      >
        {renderSession({})}
      </div>
    </Provider>
  )
}, sameSessionWindow)
