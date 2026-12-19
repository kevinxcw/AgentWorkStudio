import { isImagePath, isMarkdownPath } from '../../shared/fileKinds'
import { errorMessage, workbenchApi } from '../api'
import { renderMarkdown, resolveLocalMarkdownPath, resolveMarkdownLink } from './engine'
import { hydrateMermaidBlocks } from './mermaid'
import { parseWikiLink, wikiDisplayText, type WikiLink } from './wiki'
import { resolveWikiLink } from './wikiResolver'

const imageDataUrlCache = new Map<string, Promise<string>>()

/** Drop cached data URLs; tests and future explicit-refresh actions can call it. */
export function clearMarkdownImageCache(): void {
  imageDataUrlCache.clear()
}

export function loadMarkdownImageDataUrl(path: string): Promise<string> {
  const existing = imageDataUrlCache.get(path)
  if (existing) return existing
  const pending = workbenchApi
    .readImage(path)
    .then((image) => `data:${image.mime};base64,${image.base64}`)
  imageDataUrlCache.set(path, pending)
  pending.catch(() => {
    if (imageDataUrlCache.get(path) === pending) imageDataUrlCache.delete(path)
  })
  return pending
}

interface MarkdownDomOptions {
  documentPath: string
  home: string
  workspaceRoot?: string
  onOpenPath?: (path: string, fragment?: string) => void
  onOpenFragment?: (fragment: string) => void
  onLinkError?: (message: string) => void
  /** Internal recursion guard for transcluded notes. */
  embedChain?: string[]
  depth?: number
}

function replaceWithImageError(image: HTMLImageElement, message: string): void {
  const fallback = document.createElement('span')
  fallback.className = 'md-image-error'
  fallback.setAttribute('role', 'img')
  fallback.setAttribute('aria-label', `图片无法加载：${message}`)
  fallback.textContent = `图片无法加载：${message}`
  image.replaceWith(fallback)
}

function decodeWikiRaw(raw: string | null): WikiLink | null {
  if (!raw) return null
  try {
    return parseWikiLink(decodeURIComponent(raw), true)
  } catch {
    return parseWikiLink(raw, true)
  }
}

function decodeWikiAnchorRaw(raw: string | null): WikiLink | null {
  if (!raw) return null
  try {
    return parseWikiLink(decodeURIComponent(raw), false)
  } catch {
    return parseWikiLink(raw, false)
  }
}

/**
 * Hydrate read-only Markdown DOM produced by renderMarkdown. Local images,
 * Mermaid diagrams, wikilink/embeds and links are all wired here; raw HTML is
 * never enabled by the renderer. Returns a cleanup function for React effects.
 */
export function hydrateMarkdownDom(root: HTMLElement, options: MarkdownDomOptions): () => void {
  const controller = new AbortController()
  const { signal } = controller
  const ownedCleanups: Array<() => void> = []
  const register = (cleanup: () => void) => {
    if (signal.aborted) cleanup()
    else ownedCleanups.push(cleanup)
  }
  const depth = options.depth ?? 0
  const workspaceRoot = options.workspaceRoot ?? options.home
  const reportLinkError = (error: unknown) => {
    options.onLinkError?.(errorMessage(error))
  }

  for (const image of root.querySelectorAll<HTMLImageElement>('img[data-aws-local-image]')) {
    const src = image.getAttribute('data-aws-local-image') ?? ''
    const localPath = resolveLocalMarkdownPath(src, options.documentPath, options.home)
    if (!localPath) {
      replaceWithImageError(image, `无法解析路径“${src}”`)
      continue
    }
    if (!isImagePath(localPath)) {
      replaceWithImageError(image, `“${src}”不是支持的图片格式`)
      continue
    }
    image.classList.add('md-image-pending')
    loadMarkdownImageDataUrl(localPath)
      .then((dataUrl) => {
        if (!image.isConnected || signal.aborted) return
        const loaded = () => image.classList.remove('md-image-pending')
        image.addEventListener('load', loaded, { once: true, signal })
        image.src = dataUrl
      })
      .catch((error: unknown) => {
        if (image.isConnected && !signal.aborted) replaceWithImageError(image, errorMessage(error))
      })
  }

  // Embeds first so nested rendered notes are hydrated recursively.
  for (const container of root.querySelectorAll<HTMLElement>('[data-aws-wiki-embed]')) {
    if (container.classList.contains('md-wiki-embed-image')) continue
    const link = decodeWikiRaw(container.getAttribute('data-aws-wiki-embed'))
    if (!link) {
      container.textContent = '无法解析嵌入链接'
      container.classList.add('md-wiki-unresolved')
      continue
    }
    void (async () => {
      try {
        const resolved = await resolveWikiLink(link, options.documentPath, options.home, workspaceRoot)
        if (signal.aborted || !container.isConnected) return
        if (resolved.kind === 'directory') {
          renderEmbedFile(container, link, resolved.path)
          return
        }
        if (isImagePath(resolved.path)) {
          const image = document.createElement('img')
          image.className = 'md-image md-wiki-embed-image'
          image.alt = link.alias ?? wikiDisplayText(link)
          image.loading = 'lazy'
          image.decoding = 'async'
          image.dataset.wikiResolvedPath = resolved.path
          if (link.width) image.style.width = `${Math.min(1600, Math.max(24, link.width))}px`
          container.classList.add('md-wiki-embed-image')
          container.replaceChildren(image)
          image.addEventListener('click', () => options.onOpenPath?.(resolved.path), { signal })
          loadMarkdownImageDataUrl(resolved.path)
            .then((dataUrl) => {
              if (!signal.aborted) image.src = dataUrl
            })
            .catch((error: unknown) => {
              if (!signal.aborted && image.isConnected) replaceWithImageError(image, errorMessage(error))
            })
          return
        }
        if (isMarkdownPath(resolved.path)) {
          const chain = options.embedChain ?? [options.documentPath]
          if (depth >= 3 || chain.includes(resolved.path)) {
            renderEmbedUnavailable(container, '嵌套过深或出现循环嵌入', resolved.path)
            return
          }
          const file = await workbenchApi.readFile(resolved.path)
          if (signal.aborted || !container.isConnected) return
          const article = document.createElement('div')
          article.className = 'md-wiki-embed-note md-body'
          article.dataset.wikiResolvedPath = resolved.path
          article.innerHTML = renderMarkdown(file.content)
          container.classList.add('md-wiki-embed-note-wrap')
          container.replaceChildren(article)
          const childCleanup = hydrateMarkdownDom(article, {
            ...options,
            documentPath: resolved.path,
            embedChain: [...chain, resolved.path],
            depth: depth + 1,
          })
          register(childCleanup)
          return
        }
        renderEmbedFile(container, link, resolved.path)
      } catch (error) {
        if (signal.aborted || !container.isConnected) return
        container.classList.add('md-wiki-unresolved')
        container.textContent = `无法嵌入 ${wikiDisplayText(link)}：${errorMessage(error)}`
      }
    })()
  }

  const handleWikiOpen = async (link: WikiLink) => {
    try {
      const resolved = await resolveWikiLink(link, options.documentPath, options.home, workspaceRoot)
      if (!link.targetPath && resolved.fragment) {
        options.onOpenFragment?.(resolved.fragment)
      } else {
        options.onOpenPath?.(resolved.path, resolved.fragment)
      }
    } catch (error) {
      reportLinkError(error)
    }
  }

  for (const anchor of root.querySelectorAll<HTMLElement>('a[data-wikilink]')) {
    const link = decodeWikiAnchorRaw(anchor.getAttribute('data-wikilink'))
    if (!link) continue
    anchor.setAttribute('title', link.targetPath ? `打开 ${link.targetPath}` : '跳到当前文档标题')
    const onWikiClick = (event: MouseEvent) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      void handleWikiOpen(link)
    }
    anchor.addEventListener('click', onWikiClick, { signal })
    register(() => anchor.removeEventListener('click', onWikiClick))
  }

  const onClick = (event: MouseEvent) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const anchor = target.closest('a')
    if (!(anchor instanceof HTMLAnchorElement) || !root.contains(anchor)) return
    if (anchor.hasAttribute('data-wikilink')) return
    if (anchor.dataset.wikiEmbedFile === 'true') {
      event.preventDefault()
      // The URL on file cards is already an absolute target path.
      options.onOpenPath?.(anchor.dataset.wikiPath ?? anchor.getAttribute('href') ?? '')
      return
    }
    event.preventDefault()
    const href = anchor.getAttribute('href')
    if (!href) return
    const destination = resolveMarkdownLink(href, options.documentPath, options.home)
    if (!destination) return
    if (destination.kind === 'local') {
      options.onOpenPath?.(destination.path, destination.fragment)
    } else if (destination.kind === 'anchor') {
      options.onOpenFragment?.(destination.fragment)
    } else {
      window.open(destination.href, '_blank', 'noopener,noreferrer')
    }
  }
  root.addEventListener('click', onClick)
  register(() => root.removeEventListener('click', onClick))
  void hydrateMermaidBlocks(root, signal)

  return () => {
    controller.abort()
    for (const cleanup of ownedCleanups.splice(0)) cleanup()
  }
}

function renderEmbedFile(
  container: HTMLElement,
  link: WikiLink,
  path: string,
): void {
  const card = document.createElement('a')
  card.href = '#'
  card.className = 'md-wiki-embed-file'
  card.dataset.wikiEmbedFile = 'true'
  card.dataset.wikiPath = path
  card.textContent = `${wikiDisplayText(link)} · 在新窗口打开`
  container.classList.add('md-wiki-embed-file-wrap')
  container.replaceChildren(card)
}

function renderEmbedUnavailable(
  container: HTMLElement,
  message: string,
  path: string,
): void {
  const button = document.createElement('a')
  button.href = '#'
  button.className = 'md-wiki-embed-file'
  button.dataset.wikiEmbedFile = 'true'
  button.dataset.wikiPath = path
  button.textContent = `${message} · 在新窗口打开`
  container.replaceChildren(button)
}
