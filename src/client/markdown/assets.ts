import { isImagePath } from '../../shared/fileKinds'
import { errorMessage, workbenchApi } from '../api'
import { resolveLocalMarkdownPath, resolveMarkdownLink } from './engine'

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
  onOpenPath?: (path: string) => void
}

function replaceWithImageError(image: HTMLImageElement, message: string): void {
  const fallback = document.createElement('span')
  fallback.className = 'md-image-error'
  fallback.setAttribute('role', 'img')
  fallback.setAttribute('aria-label', `图片无法加载：${message}`)
  fallback.textContent = `图片无法加载：${message}`
  image.replaceWith(fallback)
}

/**
 * Local Markdown images are not browser-resolvable relative paths. Hydrate the
 * marked `<img data-aws-local-image>` placeholders through the Host's read-only
 * image endpoint, and make link clicks explicit so the DSH document itself
 * never navigates away. Returns an abort/cleanup callback for React effects.
 */
export function hydrateMarkdownDom(root: HTMLElement, options: MarkdownDomOptions): () => void {
  const controller = new AbortController()
  const { signal } = controller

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
        if (!image.isConnected) return
        const loaded = () => image.classList.remove('md-image-pending')
        image.addEventListener('load', loaded, { once: true, signal })
        image.src = dataUrl
      })
      .catch((error: unknown) => {
        if (image.isConnected) replaceWithImageError(image, errorMessage(error))
      })
  }

  const onClick = (event: MouseEvent) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const anchor = target.closest('a')
    if (!anchor || !root.contains(anchor)) return
    event.preventDefault()
    const href = anchor.getAttribute('href')
    if (!href) return
    const destination = resolveMarkdownLink(href, options.documentPath, options.home)
    if (!destination) return
    if (destination.kind === 'local') {
      options.onOpenPath?.(destination.path)
    } else {
      window.open(destination.href, '_blank', 'noopener,noreferrer')
    }
  }
  root.addEventListener('click', onClick)
  return () => {
    controller.abort()
    root.removeEventListener('click', onClick)
  }
}
