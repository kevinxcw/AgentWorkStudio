import { describe, expect, it } from 'vitest'
import {
  expandHomePath,
  formatHomePath,
  normalizeAbsolutePath,
  parentDirectory,
  resolveLegacyWorkbenchPath,
  resolveUserPath,
} from '../src/shared/paths'

describe('shared POSIX path helpers', () => {
  it('normalizes absolute paths without a platform API', () => {
    expect(normalizeAbsolutePath('/Users/example//work/../data/.')).toBe('/Users/example/data')
    expect(normalizeAbsolutePath('/')).toBe('/')
    expect(normalizeAbsolutePath('/../../data')).toBe('/data')
  })

  it('expands home and resolves relative user input against a base directory', () => {
    const home = '/Users/example'
    expect(expandHomePath('~', home)).toBe(home)
    expect(expandHomePath('~/data', home)).toBe('/Users/example/data')
    expect(expandHomePath('/tmp/../data', home)).toBe('/data')
    expect(expandHomePath('relative', home)).toBeNull()
    expect(resolveUserPath('other', home, '/tmp/fixture')).toBe('/tmp/fixture/other')
    expect(resolveUserPath('~/data', home, '/tmp/fixture')).toBe('/Users/example/data')
    expect(resolveUserPath('other', home)).toBeNull()
  })

  it('finds parents, migrates older relative workbench paths, and abbreviates display paths', () => {
    expect(parentDirectory('/Users/example/data/file.md')).toBe('/Users/example/data')
    expect(parentDirectory('/')).toBe('/')
    expect(resolveLegacyWorkbenchPath('notes/draft.md', '/Users/example')).toBe(
      '/Users/example/notes/draft.md',
    )
    expect(formatHomePath('/Users/example/data', '/Users/example')).toBe('~/data')
    expect(formatHomePath('/tmp/other', '/Users/example')).toBe('/tmp/other')
    expect(formatHomePath('/Users/example/' + 'a'.repeat(100), '/Users/example', 30)).toContain('…')
  })
})

