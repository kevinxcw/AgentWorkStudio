import { useEffect, useMemo, useRef } from 'react'
import { hydrateMarkdownDom } from '../../markdown/assets'
import { renderMarkdown } from '../../markdown/engine'

export interface MarkdownViewProps {
  content: string
  documentPath: string
  home: string
  onOpenPath?: (path: string) => void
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
  onOpenPath,
  className = '',
}: MarkdownViewProps) {
  const articleRef = useRef<HTMLElement>(null)
  const html = useMemo(() => renderMarkdown(content), [content])

  useEffect(() => {
    const root = articleRef.current
    if (!root) return
    return hydrateMarkdownDom(root, { documentPath, home, onOpenPath })
  }, [html, documentPath, home, onOpenPath])

  return (
    <div
      className={`markdown-reading ${className}`.trim()}
      data-testid="markdown-reading"
      tabIndex={0}
      aria-label="Markdown 阅读视图"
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
