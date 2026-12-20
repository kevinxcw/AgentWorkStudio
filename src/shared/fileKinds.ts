/** File-extension dispatch for workbench windows. Paths are POSIX absolute paths. */

export type ImageMime =
  | 'image/png'
  | 'image/jpeg'
  | 'image/gif'
  | 'image/webp'
  | 'image/avif'
  | 'image/bmp'
  | 'image/svg+xml'

export type ReadonlyDocumentKind = 'pdf' | 'docx' | 'pptx' | 'xlsx'
export type LocalFileKind = 'markdown' | 'image' | 'document' | 'html' | 'text'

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

const READONLY_DOCUMENT_KIND_BY_EXTENSION: Record<string, ReadonlyDocumentKind> = {
  pdf: 'pdf',
  docx: 'docx',
  pptx: 'pptx',
  xlsx: 'xlsx',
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

export function readonlyDocumentKindForPath(path: string): ReadonlyDocumentKind | undefined {
  return READONLY_DOCUMENT_KIND_BY_EXTENSION[fileExtension(path)]
}

export function isReadonlyDocumentPath(path: string): boolean {
  return readonlyDocumentKindForPath(path) !== undefined
}

/** Local pages preview in the workbench browser; `.htm` is the legacy spelling. */
export function isHtmlPath(path: string): boolean {
  const extension = fileExtension(path)
  return extension === 'html' || extension === 'htm'
}

export function localFileKind(path: string): LocalFileKind {
  if (isImagePath(path)) return 'image'
  if (isReadonlyDocumentPath(path)) return 'document'
  if (isHtmlPath(path)) return 'html'
  // CSV/TSV intentionally stay in the editor: their source text is directly
  // editable. "Open with default app" is the route to a spreadsheet UI.
  return markdownFileKind(path)
}
