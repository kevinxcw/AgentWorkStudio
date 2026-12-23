import { execFileSync } from 'node:child_process'

/**
 * Platform conventions used only after the user has confirmed a name
 * collision. The desktop shells do not expose one portable "give this a
 * unique name" API, so the Host owns these small adapters. Names are never
 * prescribed by the renderer and never overwrite an existing item.
 */
export interface FileNamingConvention {
  platform: 'macos' | 'windows' | 'linux'
  /** Mirrors the user's file-manager language for localized suffixes. */
  chinese: boolean
}

export type CollisionCause = 'copy' | 'rename' | 'move' | 'trash'

function localeFromEnvironment(env: NodeJS.ProcessEnv): string | undefined {
  for (const key of ['LC_ALL', 'LC_MESSAGES', 'LANG'] as const) {
    const value = env[key]?.trim()
    if (value && !/^(?:C|POSIX)(?:\.|$)/i.test(value)) return value
  }
  return undefined
}

function platformUserLocale(platform: NodeJS.Platform): string | undefined {
  if (platform !== 'darwin') return undefined
  try {
    const output = execFileSync('/usr/bin/defaults', ['read', '-g', 'AppleLanguages'], {
      encoding: 'utf8',
      timeout: 500,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const first = output.match(/[A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*/)?.[0]
    return first
  } catch {
    return undefined
  }
}

export function detectFileNamingConvention(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): FileNamingConvention {
  const explicit = env.AGENT_WORK_STUDIO_LOCALE?.trim()
  const detected = explicit
    || localeFromEnvironment(env)
    || platformUserLocale(platform)
    || (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().locale : undefined)
    || 'en-US'
  return {
    platform: platform === 'darwin' ? 'macos' : platform === 'win32' ? 'windows' : 'linux',
    chinese: /^zh(?:[-_]|$)/i.test(detected),
  }
}

export function splitFileExtension(
  name: string,
  kind: 'file' | 'directory',
): { stem: string; extension: string } {
  if (kind === 'directory') return { stem: name, extension: '' }
  const dot = name.lastIndexOf('.')
  // Dotfiles (".env", ".gitignore") and trailing-dot names have no extension
  // to keep apart from the stem.
  if (dot <= 0 || dot === name.length - 1) return { stem: name, extension: '' }
  return { stem: name.slice(0, dot), extension: name.slice(dot) }
}

/**
 * Zero-based collision candidate. Attempt 0 is the first renamed copy, so
 * callers try 0, 1, 2… until the filesystem reports a free name.
 *
 * - macOS: "Report copy.pdf", "Report copy 2.pdf" (Finder-style, localized).
 * - Windows copies: "Report - Copy.pdf", "Report - Copy (2).pdf".
 * - Windows rename/move collisions: "Report (1).pdf", "Report (2).pdf".
 * - Linux: "Report (1).pdf", "Report (2).pdf".
 */
export function collisionCandidateName(
  desiredName: string,
  kind: 'file' | 'directory',
  convention: FileNamingConvention,
  cause: CollisionCause,
  attempt: number,
): string {
  const { stem, extension } = splitFileExtension(desiredName, kind)
  const number = Math.max(0, Math.floor(attempt))
  if (convention.platform === 'macos' || cause === 'trash') {
    if (convention.platform === 'windows' && cause === 'trash') {
      return `${stem} - ${convention.chinese ? '副本' : 'Copy'}${number === 0 ? '' : ` (${number + 1})`}${extension}`
    }
    if (convention.platform === 'linux') {
      return `${stem} (${number + 1})${extension}`
    }
    const marker = convention.chinese ? '副本' : 'copy'
    return `${stem} ${marker}${number === 0 ? '' : ` ${number + 1}`}${extension}`
  }
  if (convention.platform === 'windows') {
    if (cause === 'copy') {
      const marker = convention.chinese ? '副本' : 'Copy'
      return `${stem} - ${marker}${number === 0 ? '' : ` (${number + 1})`}${extension}`
    }
    return `${stem} (${number + 1})${extension}`
  }
  return `${stem} (${number + 1})${extension}`
}
