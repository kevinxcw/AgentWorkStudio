import { useEffect, useMemo, useRef } from 'react'
import { hydrateMarkdownDom } from '../../markdown/assets'
import { renderMarkdown } from '../../markdown/engine'
import { findRenderedHeading } from '../../markdown/headings'

export interface MarkdownViewProps {
  content: string
  documentPath: string
  home: string
  workspaceRoot?: string
  onOpenPath?: (path: string, fragment?: string) => void
  onOpenFragment?: (fragment: string) => void
  onLinkError?: (message: string) => void
  initialScrollTop?: number
  onScrollChange?: (scrollTop: number) => void
  revealRequest?: { fragment: string; nonce: number } | null
  className?: string
}

/**
 * Read-only rendered Markdown. Editing is impossible by construction: there is
 * no form control or contenteditable surface, only a sanitized static subtree.
 */
export function MarkdownView({
  content,
  documentPath,
  home,
  workspaceRoot,
  onOpenPath,
  onOpenFragment,
  onLinkError,
  initialScrollTop,
  onScrollChange,
  revealRequest,
  className = '',
}: MarkdownViewProps) {
  const articleRef = useRef<HTMLElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const restoredPathRef = useRef<string | null>(null)
  const restoreRef = useRef({ path: documentPath, top: initialScrollTop ?? 0 })
  if (restoreRef.current.path !== documentPath) {
    restoreRef.current = { path: documentPath, top: initialScrollTop ?? 0 }
  }
  const html = useMemo(() => renderMarkdown(content), [content])

  useEffect(() => {
    const root = articleRef.current
    if (!root) return
    return hydrateMarkdownDom(root, {
      documentPath,
      home,
      workspaceRoot,
      onOpenPath,
      onOpenFragment,
      onLinkError,
    })
  }, [html, documentPath, home, workspaceRoot, onOpenPath, onOpenFragment, onLinkError])

  useEffect(() => {
    if (!revealRequest) return
    const root = articleRef.current
    if (!root) return
    const frame = requestAnimationFrame(() => {
      const heading = findRenderedHeading(root, revealRequest.fragment)
      heading?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(frame)
  }, [revealRequest?.nonce, revealRequest?.fragment, html])

  useEffect(() => {
    const root = rootRef.current
    if (!root || restoredPathRef.current === documentPath) return
    const top = restoreRef.current.path === documentPath ? restoreRef.current.top : 0
    const frame = requestAnimationFrame(() => {
      root.scrollTop = Math.max(0, top)
      restoredPathRef.current = documentPath
    })
    return () => cancelAnimationFrame(frame)
  }, [documentPath, html])

  return (
    <div
      ref={rootRef}
      className={`markdown-reading ${className}`.trim()}
      data-testid="markdown-reading"
      tabIndex={0}
      aria-label="Markdown 阅读视图"
      onScroll={(event) => {
        if (restoredPathRef.current !== documentPath) return
        onScrollChange?.(Math.max(0, event.currentTarget.scrollTop))
      }}
    >
      <article
        ref={articleRef}
        className="md-body"
        data-testid="markdown-content"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  )
}
