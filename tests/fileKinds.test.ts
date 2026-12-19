import { describe, expect, it } from 'vitest'
import {
  fileExtension,
  imageMimeForPath,
  isImagePath,
  isMarkdownPath,
  localFileKind,
} from '../src/shared/fileKinds'

describe('file-extension dispatch', () => {
  it('classifies Markdown, images and ordinary text case-insensitively', () => {
    expect(isMarkdownPath('/notes/readme.md')).toBe(true)
    expect(isMarkdownPath('/notes/READ.MARKDOWN')).toBe(true)
    expect(isMarkdownPath('/notes/readme.mdx')).toBe(false)
    expect(isMarkdownPath('/notes/.md')).toBe(false)
    expect(localFileKind('/tmp/pic.PNG')).toBe('image')
    expect(localFileKind('/tmp/code.ts')).toBe('text')
  })

  it('maps only browser-displayable image extensions to whitelisted MIME types', () => {
    expect(imageMimeForPath('/a.jpg')).toBe('image/jpeg')
    expect(imageMimeForPath('/a.jpeg')).toBe('image/jpeg')
    expect(imageMimeForPath('/a.gif')).toBe('image/gif')
    expect(imageMimeForPath('/a.webp')).toBe('image/webp')
    expect(imageMimeForPath('/a.avif')).toBe('image/avif')
    expect(imageMimeForPath('/a.bmp')).toBe('image/bmp')
    expect(imageMimeForPath('/a.svg')).toBe('image/svg+xml')
    expect(imageMimeForPath('/a.heic')).toBeUndefined()
    expect(isImagePath('/a.tiff')).toBe(false)
    expect(fileExtension('/dir.with.dot/README')).toBe('')
  })
})
