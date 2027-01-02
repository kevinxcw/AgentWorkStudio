/**
 * Workbench-owned keyboard shortcuts. Bindings are persisted as logical key
 * chords and resolved against the current desktop platform's defaults, so the
 * same installed plugin uses Command on macOS and Control on Windows/Linux.
 */

export const SHORTCUT_ACTION_IDS = [
  'workspace.1',
  'workspace.2',
  'workspace.3',
  'workspace.4',
  'workspace.5',
  'workspace.6',
  'workspace.7',
  'workspace.8',
  'workspace.9',
  'pane.fullscreen',
  'pane.collapse',
  'focus.up',
  'focus.down',
  'focus.left',
  'focus.right',
  'workspace.previous',
  'workspace.next',
] as const

export type ShortcutActionId = (typeof SHORTCUT_ACTION_IDS)[number]
export type ShortcutPlatform = 'mac' | 'other'

export interface KeyChord {
  key: string
  meta: boolean
  ctrl: boolean
  alt: boolean
  shift: boolean
}

export interface ShortcutOverride {
  enabled?: boolean
  /** Absent keeps the platform default; null explicitly unbinds the action. */
  binding?: KeyChord | null
}

export type ShortcutOverrides = Partial<Record<ShortcutActionId, ShortcutOverride>>

export interface ShortcutActionDefinition {
  id: ShortcutActionId
  label: string
  group: 'workspace' | 'window' | 'focus'
}

export interface KeyboardEventLike {
  key: string
  /** Physical key code; lets macOS Option+letter record/read as the typed letter. */
  code?: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
}

export const SHORTCUT_ACTIONS: readonly ShortcutActionDefinition[] = [
  ...Array.from({ length: 9 }, (_, index) => ({
    id: `workspace.${index + 1}` as ShortcutActionId,
    label: `切换到第 ${index + 1} 个工作区`,
    group: 'workspace' as const,
  })),
  { id: 'pane.fullscreen', label: '放大/还原焦点窗口', group: 'window' },
  { id: 'pane.collapse', label: '折叠焦点窗口', group: 'window' },
  { id: 'focus.up', label: '焦点移到上方窗口', group: 'focus' },
  { id: 'focus.down', label: '焦点移到下方窗口', group: 'focus' },
  { id: 'focus.left', label: '焦点移到左侧窗口', group: 'focus' },
  { id: 'focus.right', label: '焦点移到右侧窗口', group: 'focus' },
  { id: 'workspace.previous', label: '切换到左侧工作区', group: 'workspace' },
  { id: 'workspace.next', label: '切换到右侧工作区', group: 'workspace' },
]

const ACTION_SET = new Set<string>(SHORTCUT_ACTION_IDS)

export function isShortcutActionId(value: unknown): value is ShortcutActionId {
  return typeof value === 'string' && ACTION_SET.has(value)
}

export function shortcutActionDefinition(id: ShortcutActionId): ShortcutActionDefinition {
  return SHORTCUT_ACTIONS.find((action) => action.id === id) ?? SHORTCUT_ACTIONS[0]
}

/** Only macOS gets Command defaults. Windows and Linux use Control + Alt. */
export function detectShortcutPlatform(
  navigatorLike: { platform?: string; userAgent?: string; userAgentData?: { platform?: string } } | undefined =
    typeof navigator === 'undefined' ? undefined : navigator,
): ShortcutPlatform {
  const platform = navigatorLike?.userAgentData?.platform
    ?? navigatorLike?.platform
    ?? navigatorLike?.userAgent
    ?? ''
  return /mac|iphone|ipad|ipod/i.test(platform) ? 'mac' : 'other'
}

function chord(key: string, modifiers: Partial<Omit<KeyChord, 'key'>> = {}): KeyChord {
  return {
    key,
    meta: modifiers.meta === true,
    ctrl: modifiers.ctrl === true,
    alt: modifiers.alt === true,
    shift: modifiers.shift === true,
  }
}

/**
 * Default shortcuts for the current platform. `Option` is the macOS name for
 * Alt; `Command`/Meta switches only on macOS, while Windows/Linux use Control.
 */
export function defaultShortcutBinding(
  id: ShortcutActionId,
  platform: ShortcutPlatform,
): KeyChord {
  const primary = platform === 'mac' ? { meta: true } : { ctrl: true }
  if (id.startsWith('workspace.')) {
    const digit = Number(id.slice('workspace.'.length))
    if (Number.isInteger(digit) && digit >= 1 && digit <= 9) {
      return chord(String(digit), primary)
    }
    if (id === 'workspace.previous') return chord('ArrowLeft', { ...primary, alt: true })
    if (id === 'workspace.next') return chord('ArrowRight', { ...primary, alt: true })
  }
  if (id === 'pane.fullscreen') return chord('+')
  if (id === 'pane.collapse') return chord('-')
  if (id === 'focus.up') return chord('ArrowUp', { alt: true })
  if (id === 'focus.down') return chord('ArrowDown', { alt: true })
  if (id === 'focus.left') return chord('ArrowLeft', { alt: true })
  if (id === 'focus.right') return chord('ArrowRight', { alt: true })
  return chord('')
}

export function effectiveShortcut(
  id: ShortcutActionId,
  overrides: ShortcutOverrides,
  platform: ShortcutPlatform,
): { enabled: boolean; binding: KeyChord | null; overridden: boolean } {
  const override = overrides[id]
  return {
    enabled: override?.enabled !== false,
    binding: override && 'binding' in override
      ? (override.binding ?? null)
      : defaultShortcutBinding(id, platform),
    overridden: override !== undefined,
  }
}

export function normalizeShortcutKey(key: string): string {
  if (key === ' ') return 'Space'
  if (key.length === 1 && /^[A-Z]$/.test(key)) return key.toLowerCase()
  return key
}

function physicalLetterOrDigit(code: string | undefined): string | null {
  if (!code) return null
  const letter = /^Key([A-Z])$/.exec(code)
  if (letter) return letter[1].toLowerCase()
  const digit = /^Digit([0-9])$/.exec(code)
  if (digit) return digit[1]
  return null
}

/** Turn a keyboard event into a recordable chord. Modifier-only presses wait. */
export function bindingFromKeyboardEvent(
  event: KeyboardEventLike,
): KeyChord | null {
  if (!event.key || ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Dead', 'Process'].includes(event.key)) {
    return null
  }
  let key = normalizeShortcutKey(event.key)
  let shift = event.shiftKey
  // On macOS Option+letter produces symbols such as "˚". Preserve the
  // logical letter from the physical code so Option+Command+K records and
  // replays as that chord rather than as an unrelated composed character.
  const physical = physicalLetterOrDigit(event.code)
  if (physical) {
    key = physical
    shift = event.shiftKey
  } else if (key.length === 1 && !/[a-z0-9]/.test(key)) {
    // '+', '?', '!' and similar symbols require Shift on common layouts;
    // record them as the symbol itself so the shortcut matches what was typed.
    shift = false
  }
  return chord(key, {
    meta: event.metaKey,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift,
  })
}

export function shortcutBindingMatches(
  event: KeyboardEventLike,
  binding: KeyChord,
): boolean {
  const logical = normalizeShortcutKey(event.key)
  const physical = physicalLetterOrDigit(event.code)
  if (logical !== binding.key && physical !== binding.key) return false
  if (event.metaKey !== binding.meta || event.ctrlKey !== binding.ctrl || event.altKey !== binding.alt) {
    return false
  }
  // Symbols whose physical keys require Shift still produce the same `key`.
  if (binding.key.length === 1 && !/[a-z0-9]/.test(binding.key)) return true
  return event.shiftKey === binding.shift
}

export function shortcutSignature(binding: KeyChord): string {
  return JSON.stringify([
    binding.key,
    binding.meta,
    binding.ctrl,
    binding.alt,
    binding.shift,
  ])
}

export function findShortcutConflict(
  actionId: ShortcutActionId,
  binding: KeyChord,
  overrides: ShortcutOverrides,
  platform: ShortcutPlatform,
): ShortcutActionId | undefined {
  const signature = shortcutSignature(binding)
  for (const action of SHORTCUT_ACTIONS) {
    if (action.id === actionId) continue
    const candidate = effectiveShortcut(action.id, overrides, platform)
    if (!candidate.enabled || !candidate.binding) continue
    if (shortcutSignature(candidate.binding) === signature) return action.id
  }
  return undefined
}

/** First enabled binding matching this keyboard event, or null. */
export function matchShortcutAction(
  event: KeyboardEventLike,
  overrides: ShortcutOverrides,
  platform: ShortcutPlatform,
): ShortcutActionId | null {
  for (const action of SHORTCUT_ACTIONS) {
    const effective = effectiveShortcut(action.id, overrides, platform)
    if (!effective.enabled || !effective.binding) continue
    if (shortcutBindingMatches(event, effective.binding)) return action.id
  }
  return null
}

/**
 * `+`/`-` are ordinary text inside editors, inputs and terminals. Window
 * switching (`focus.*`) and workspace switching (`workspace.*`) instead
 * intercept typing surfaces so a keyboard switch is never swallowed by the
 * currently focused input; this depends on the action, not on its binding.
 */
export function shortcutYieldsToTypingSurface(action: ShortcutActionId): boolean {
  return action === 'pane.fullscreen' || action === 'pane.collapse'
}

export function clearShortcutOverride(
  overrides: ShortcutOverrides,
  actionId: ShortcutActionId,
): ShortcutOverrides {
  if (!(actionId in overrides)) return overrides
  const next = { ...overrides }
  delete next[actionId]
  return next
}

export function formatShortcutBinding(binding: KeyChord, platform: ShortcutPlatform): string {
  const keyLabels: Record<string, string> = {
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Space: 'Space',
    Enter: 'Enter',
    Escape: 'Esc',
    Backspace: 'Backspace',
    Delete: 'Delete',
    Tab: 'Tab',
  }
  const keyLabel = keyLabels[binding.key]
    ?? (binding.shift && /^[a-z]$/.test(binding.key) ? binding.key.toUpperCase() : binding.key)
  if (platform === 'mac') {
    return [
      binding.ctrl ? '⌃' : '',
      binding.alt ? '⌥' : '',
      binding.shift ? '⇧' : '',
      binding.meta ? '⌘' : '',
      keyLabel,
    ].join('')
  }
  return [
    binding.ctrl ? 'Ctrl' : '',
    binding.alt ? 'Alt' : '',
    binding.shift ? 'Shift' : '',
    binding.meta ? 'Win' : '',
    keyLabel,
  ].filter(Boolean).join('+')
}

export function isValidKeyChord(value: unknown): value is KeyChord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.key === 'string'
    && candidate.key.length > 0
    && candidate.key.length <= 32
    && typeof candidate.meta === 'boolean'
    && typeof candidate.ctrl === 'boolean'
    && typeof candidate.alt === 'boolean'
    && typeof candidate.shift === 'boolean'
  )
}

export function isValidShortcutOverrides(value: unknown): value is ShortcutOverrides {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!isShortcutActionId(id)) return false
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
    const override = raw as Record<string, unknown>
    if (override.enabled !== undefined && typeof override.enabled !== 'boolean') return false
    if (
      override.binding !== undefined
      && override.binding !== null
      && !isValidKeyChord(override.binding)
    ) {
      return false
    }
    if (override.enabled === undefined && override.binding === undefined) return false
  }
  return true
}

export function shortcutOverridesEqual(left: ShortcutOverrides, right: ShortcutOverrides): boolean {
  const leftKeys = Object.keys(left) as ShortcutActionId[]
  const rightKeys = Object.keys(right) as ShortcutActionId[]
  if (leftKeys.length !== rightKeys.length) return false
  for (const id of leftKeys) {
    const a = left[id]
    const b = right[id]
    if (!a || !b || a.enabled !== b.enabled) return false
    if ((a.binding ?? null) === null || (b.binding ?? null) === null) {
      if ((a.binding ?? null) !== (b.binding ?? null)) return false
      continue
    }
    if (shortcutSignature(a.binding!) !== shortcutSignature(b.binding!)) return false
  }
  return true
}
