import { Component, type ErrorInfo, type ReactNode } from 'react'

interface PaneErrorBoundaryProps {
  resetKey: string
  children: ReactNode
}

interface PaneErrorBoundaryState {
  error: Error | null
}

/**
 * A malformed local document must not take down every workbench window.
 * Keep the failure local to one pane and show the actual message.
 */
export class PaneErrorBoundary extends Component<PaneErrorBoundaryProps, PaneErrorBoundaryState> {
  state: PaneErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): PaneErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[agent-work-studio] pane render failed', error, info.componentStack)
  }

  componentDidUpdate(previous: PaneErrorBoundaryProps): void {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null })
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className="placeholder-panel" data-testid="pane-render-error">
        <h3>这个窗口暂时无法显示</h3>
        <p className="error-text">{this.state.error.message}</p>
      </div>
    )
  }
}
