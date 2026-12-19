import { parentDirectory, resolveUserPath } from '../../shared/paths'
import { fileExtension, isImagePath, isReadonlyDocumentPath } from '../../shared/fileKinds'
import type { TextRange } from './mathRanges'

export interface WikiLink {
  embed: boolean
  raw: string
  targetPath: string
  fragment?: string
  alias?: string
  width?: number
}

export interface WikiRange extends TextRange {
  link: WikiLink
}

export function parseWikiLink(raw: string, embed: boolean): WikiLink | null {
  if (raw.includes('\n') || raw.includes('\r') || raw.includes('\0')) return null
  const separator = raw.indexOf('|')
  const targetPart = (separator >= 0 ? raw.slice(0, separator) : raw).trim()
  const aliasPart = separator >= 0 ? raw.slice(separator + 1).trim() : ''
  if (!targetPart && !aliasPart) return null
  const hash = targetPart.indexOf('#')
  const pathPart = (hash >= 0 ? targetPart.slice(0, hash) : targetPart).trim()
  const fragmentPart = hash >= 0 ? targetPart.slice(hash + 1).trim() : ''
  if (!pathPart && !fragmentPart) return null
  let alias = aliasPart || undefined
  let width: number | undefined
  if (embed && alias && /^\d+(?:x\d+)?$/.test(alias)) {
    width = Number(alias.split('x')[0])
    alias = undefined
  }
  return {
    embed,
    raw,
    targetPath: pathPart,
    ...(fragmentPart ? { fragment: fragmentPart } : {}),
    ...(alias ? { alias } : {}),
    ...(width ? { width } : {}),
  }
}

/** Scan wiki links outside code/math ranges. Nested brackets are not links. */
export function findWikiRanges(source: string, excluded: TextRange[] = []): WikiRange[] {
  const blocked = excluded
    .filter((range) => range.to > range.from)
    .slice()
    .sort((left, right) => left.from - right.from)
  let blockedIndex = 0
  const ranges: WikiRange[] = []
  let cursor = 0
  while (cursor < source.length) {
    while (blockedIndex < blocked.length && blocked[blockedIndex].to <= cursor) blockedIndex++
    const owner = blocked[blockedIndex]
    if (owner && cursor >= owner.from && cursor < owner.to) {
      cursor = owner.to
      continue
    }
    if (source[cursor] === '\\') {
      cursor += 2
      continue
    }
    const embed = source.startsWith('![[', cursor)
    const opening = embed ? cursor + 3 : cursor + 2
    if (!embed && !source.startsWith('[[', cursor)) {
      cursor++
      continue
    }
    const close = source.indexOf(']]', opening)
    if (close < 0) {
      cursor++
      continue
    }
    const inner = source.slice(opening, close)
    if (
      !inner.trim()
      || inner.includes('\n')
      || inner.includes('\r')
      || inner.includes('[')
      || inner.includes(']')
    ) {
      cursor++
      continue
    }
    const link = parseWikiLink(inner, embed)
    if (!link) {
      cursor++
      continue
    }
    ranges.push({
      from: cursor,
      to: close + 2,
      link,
    })
    cursor = close + 2
  }
  return ranges
}

export function wikiDisplayText(link: WikiLink): string {
  if (link.alias) return link.alias
  if (link.targetPath) {
    const clean = link.targetPath.replace(/\/+$/, '')
    const base = clean.slice(clean.lastIndexOf('/') + 1)
    return base.replace(/\.md$/i, '') || base
  }
  return link.fragment ? `#${link.fragment}` : ''
}

export function wikiCandidatePaths(
  targetPath: string,
  sourceDocument: string,
  home: string,
  workspaceRoot: string,
): string[] {
  const bases = [parentDirectory(sourceDocument), workspaceRoot].filter(
    (value, index, all) => value.startsWith('/') && all.indexOf(value) === index,
  )
  const extension = fileExtension(targetPath)
  const candidates: string[] = []
  const add = (path: string | null) => {
    if (path && !candidates.includes(path)) candidates.push(path)
  }
  for (const base of bases) {
    const resolved = resolveUserPath(targetPath, home, base)
    if (!resolved) continue
    if (!extension) add(`${resolved}.md`)
    add(resolved)
    if (
      extension
      && extension !== 'md'
      && extension !== 'markdown'
      && !isImagePath(resolved)
      && !isReadonlyDocumentPath(resolved)
    ) {
      add(`${resolved}.md`)
    }
  }
  return candidates
}

export function wikiSearchNames(targetPath: string): string[] {
  const clean = targetPath.replace(/\/+$/, '')
  const base = clean.slice(clean.lastIndexOf('/') + 1)
  const extension = fileExtension(base)
  const names: string[] = []
  const add = (name: string) => {
    if (name && !names.includes(name)) names.push(name)
  }
  add(base)
  if (!extension) add(`${base}.md`)
  return names
}
