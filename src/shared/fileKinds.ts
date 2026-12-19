/** File-extension dispatch for workbench windows. Paths are POSIX absolute paths. */

export type ImageMime =
  | 'image/png'
  | 'image/jpeg'
  | 'image/gif'
  | 'image/webp'
  | 'image/avif'
  | 'image/bmp'
  | 'image/svg+xml'

export type LocalFileKind = 'markdown' | 'image' | 'text'

const IMAGE_MIME_BY_EXTENSION: Record<string, ImageMime> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
}

/** Lowercase extension without the dot; dotfiles such as `.gitignore` have none. */
export function fileExtension(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? '' : name.slice(dot + 1)
}

export function markdownFileKind(path: string): 'markdown' | 'text' {
  const extension = fileExtension(path)
  return extension === 'md' || extension === 'markdown' ? 'markdown' : 'text'
}

export function isMarkdownPath(path: string): boolean {
  return markdownFileKind(path) === 'markdown'
}

export function imageMimeForPath(path: string): ImageMime | undefined {
  return IMAGE_MIME_BY_EXTENSION[fileExtension(path)]
}

export function isImagePath(path: string): boolean {
  return imageMimeForPath(path) !== undefined
}

export function localFileKind(path: string): LocalFileKind {
  if (isImagePath(path)) return 'image'
  return markdownFileKind(path)
}
