import { Component, memo, type ErrorInfo, type ReactNode } from 'react'
import { PanelsTopLeft, TriangleAlert } from 'lucide-react'
import type { AppInstance } from '../../../shared/types'
import { useWorkbench } from './WorkbenchContext'

class NativeViewBoundary extends Component<
  { children: ReactNode; panelId: string },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn('[agent-work-studio] native DSH page failed in a workbench window', this.props.panelId, error, info)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="window-placeholder window-placeholder-error" role="alert">
          <TriangleAlert size={24} />
          <strong>这个 DSH 页面无法在窗口中渲染</strong>
          <p>{this.state.error.message}</p>
          <button className="primary-button" type="button" onClick={() => this.setState({ error: null })}>
            重试渲染
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

/**
 * Renders the captured live React component with the exact props DSH gave it
 * at its real `main` slot. This keeps its plugin-manager store, locale,
 * commands, child slots and session-free behavior intact.
 */
export const NativePageWindow = memo(function NativePageWindow({ app }: { app: AppInstance }) {
  const { controller } = useWorkbench()
  const capture = controller.getNativeCapture(app.panelId)
  if (!capture) {
    return (
      <div className="window-placeholder" role="alert">
        <PanelsTopLeft size={24} />
        <strong>正在等待 DSH 页面视图…</strong>
        <p>退出并重新开启工作台模式后可恢复这个窗口。</p>
      </div>
    )
  }
  const Original = capture.component
  return (
    <NativeViewBoundary panelId={app.panelId ?? 'unknown'}>
      <div
        className="aws-native-page"
        data-testid="workbench-native-window"
        data-panel-id={app.panelId}
      >
        <Original {...capture.props} />
      </div>
    </NativeViewBoundary>
  )
})
