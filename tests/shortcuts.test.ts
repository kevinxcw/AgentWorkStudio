import { describe, expect, it } from 'vitest'
import {
  bindingFromKeyboardEvent,
  clearShortcutOverride,
  defaultShortcutBinding,
  detectShortcutPlatform,
  effectiveShortcut,
  findShortcutConflict,
  formatShortcutBinding,
  isValidShortcutOverrides,
  matchShortcutAction,
  shortcutYieldsToTypingSurface,
  shortcutOverridesEqual,
  shortcutSignature,
  type KeyChord,
  type KeyboardEventLike,
  type ShortcutOverrides,
} from '../src/shared/shortcuts'

function key(
  value: string,
  modifiers: Partial<Pick<KeyboardEventLike, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>> = {},
): KeyboardEventLike {
  return {
    key: value,
    code: modifiers.code,
    metaKey: modifiers.metaKey === true,
    ctrlKey: modifiers.ctrlKey === true,
    altKey: modifiers.altKey === true,
    shiftKey: modifiers.shiftKey === true,
  }
}

const chord = (value: string, modifiers: Partial<Omit<KeyChord, 'key'>> = {}): KeyChord => ({
  key: value,
  meta: modifiers.meta === true,
  ctrl: modifiers.ctrl === true,
  alt: modifiers.alt === true,
  shift: modifiers.shift === true,
})

describe('platform shortcut defaults', () => {
  it('uses Command on macOS and Control on Windows/Linux', () => {
    expect(detectShortcutPlatform({ platform: 'MacIntel' })).toBe('mac')
    expect(detectShortcutPlatform({ platform: 'Win32' })).toBe('other')
    expect(detectShortcutPlatform({ platform: 'Linux x86_64' })).toBe('other')
    expect(defaultShortcutBinding('workspace.1', 'mac')).toMatchObject({ key: '1', meta: true, ctrl: false })
    expect(defaultShortcutBinding('workspace.1', 'other')).toMatchObject({ key: '1', meta: false, ctrl: true })
    expect(defaultShortcutBinding('focus.up', 'mac')).toMatchObject({ key: 'ArrowUp', alt: true })
    expect(defaultShortcutBinding('focus.up', 'other')).toMatchObject({ key: 'ArrowUp', alt: true, ctrl: false })
    expect(defaultShortcutBinding('workspace.previous', 'mac')).toMatchObject({
      key: 'ArrowLeft',
      meta: true,
      alt: true,
      ctrl: false,
    })
    expect(defaultShortcutBinding('workspace.previous', 'other')).toMatchObject({
      key: 'ArrowLeft',
      meta: false,
      alt: true,
      ctrl: true,
    })
    expect(defaultShortcutBinding('pane.fullscreen', 'mac')).toEqual(chord('+'))
    expect(defaultShortcutBinding('pane.collapse', 'other')).toEqual(chord('-'))
  })

  it('formats native labels for menus and the shortcut recorder', () => {
    expect(formatShortcutBinding(defaultShortcutBinding('workspace.3', 'mac'), 'mac')).toBe('⌘3')
    expect(formatShortcutBinding(defaultShortcutBinding('focus.left', 'mac'), 'mac')).toBe('⌥←')
    expect(formatShortcutBinding(defaultShortcutBinding('workspace.previous', 'mac'), 'mac')).toBe('⌥⌘←')
    expect(formatShortcutBinding(defaultShortcutBinding('workspace.3', 'other'), 'other')).toBe('Ctrl+3')
    expect(formatShortcutBinding(defaultShortcutBinding('focus.up', 'other'), 'other')).toBe('Alt+↑')
    expect(formatShortcutBinding(defaultShortcutBinding('workspace.previous', 'other'), 'other')).toBe('Ctrl+Alt+←')
    expect(formatShortcutBinding(chord('k', { ctrl: true, shift: true }), 'other')).toBe('Ctrl+Shift+K')
  })

  it('matches only the current platform defaults and ignores injected modifiers', () => {
    expect(matchShortcutAction(key('1', { metaKey: true }), {}, 'mac')).toBe('workspace.1')
    expect(matchShortcutAction(key('1', { ctrlKey: true }), {}, 'mac')).toBeNull()
    expect(matchShortcutAction(key('1', { ctrlKey: true }), {}, 'other')).toBe('workspace.1')
    expect(matchShortcutAction(key('ArrowUp', { altKey: true }), {}, 'mac')).toBe('focus.up')
    expect(matchShortcutAction(key('ArrowLeft', { metaKey: true, altKey: true }), {}, 'mac'))
      .toBe('workspace.previous')
    expect(matchShortcutAction(key('ArrowRight', { ctrlKey: true, altKey: true }), {}, 'other'))
      .toBe('workspace.next')
    // '+' usually requires Shift on ANSI layouts; its logical key still matches.
    expect(matchShortcutAction(key('+', { shiftKey: true }), {}, 'mac')).toBe('pane.fullscreen')
    expect(matchShortcutAction(key('-'), {}, 'mac')).toBe('pane.collapse')
    // Extra Shift on an arrow chord is a different chord.
    expect(matchShortcutAction(key('ArrowUp', { altKey: true, shiftKey: true }), {}, 'mac')).toBeNull()
  })
})

describe('recording, toggles, validation and conflicts', () => {
  it('normalizes recorded events while waiting for non-modifier keys', () => {
    expect(bindingFromKeyboardEvent(key('Meta', { metaKey: true }))).toBeNull()
    expect(bindingFromKeyboardEvent(key('A', { metaKey: true, shiftKey: true }))).toEqual({
      key: 'a',
      meta: true,
      ctrl: false,
      alt: false,
      shift: true,
    })
    expect(bindingFromKeyboardEvent(key('+', { shiftKey: true }))).toEqual({
      key: '+',
      meta: false,
      ctrl: false,
      alt: false,
      shift: false,
    })
    expect(bindingFromKeyboardEvent(key(' ', {}))).toMatchObject({ key: 'Space' })
    expect(bindingFromKeyboardEvent(key('ArrowUp', { altKey: true }))).toEqual({
      key: 'ArrowUp',
      meta: false,
      ctrl: false,
      alt: true,
      shift: false,
    })
    // macOS Option+Command+K reports the composed character in event.key;
    // recording and matching still identify the physical K chord.
    const macOptionK = key('˚', { code: 'KeyK', metaKey: true, altKey: true })
    expect(bindingFromKeyboardEvent(macOptionK)).toEqual({
      key: 'k',
      meta: true,
      ctrl: false,
      alt: true,
      shift: false,
    })
    expect(matchShortcutAction(macOptionK, {
      'pane.collapse': { binding: bindingFromKeyboardEvent(macOptionK) },
    }, 'mac')).toBe('pane.collapse')
    expect(bindingFromKeyboardEvent(key('@', { code: 'Digit2', shiftKey: true }))).toMatchObject({
      key: '2',
      shift: true,
    })
  })

  it('supports disable, custom binding and reset overrides', () => {
    const overrides: ShortcutOverrides = {
      'workspace.1': { enabled: false },
      'pane.fullscreen': { binding: chord('z', { ctrl: true }) },
    }
    expect(effectiveShortcut('workspace.1', overrides, 'mac')).toMatchObject({
      enabled: false,
      overridden: true,
      binding: { key: '1', meta: true },
    })
    expect(effectiveShortcut('pane.fullscreen', overrides, 'other')).toMatchObject({
      enabled: true,
      overridden: true,
      binding: { key: 'z', ctrl: true },
    })
    expect(matchShortcutAction(key('1', { metaKey: true }), overrides, 'mac')).toBeNull()
    expect(matchShortcutAction(key('z', { ctrlKey: true }), overrides, 'other')).toBe('pane.fullscreen')
    expect(matchShortcutAction(key('+'), overrides, 'mac')).toBeNull()
    expect(clearShortcutOverride(overrides, 'workspace.1')).toEqual({
      'pane.fullscreen': { binding: chord('z', { ctrl: true }) },
    })
    const empty: ShortcutOverrides = {}
    expect(clearShortcutOverride(empty, 'workspace.1')).toBe(empty)
  })

  it('detects conflicts against enabled effective bindings and ignores disabled actions', () => {
    const conflict = chord('2', { meta: true })
    expect(findShortcutConflict('workspace.1', conflict, {}, 'mac')).toBe('workspace.2')
    expect(findShortcutConflict('workspace.1', conflict, { 'workspace.2': { enabled: false } }, 'mac'))
      .toBeUndefined()
    expect(findShortcutConflict('workspace.1', chord('2', { ctrl: true }), {}, 'mac')).toBeUndefined()
    expect(findShortcutConflict('workspace.1', chord('2', { ctrl: true }), {}, 'other')).toBe('workspace.2')
    const custom = chord('k', { ctrl: true, alt: true })
    expect(findShortcutConflict('workspace.1', custom, { 'pane.collapse': { binding: custom } }, 'other'))
      .toBe('pane.collapse')
  })

  it('validates chords, known actions and complete boolean modifiers', () => {
    expect(isValidShortcutOverrides({})).toBe(true)
    expect(isValidShortcutOverrides({
      'workspace.1': { enabled: false },
      'focus.up': { binding: chord('ArrowUp', { alt: true }) },
      'workspace.9': { binding: null },
    })).toBe(true)
    expect(isValidShortcutOverrides({ unknown: { enabled: false } })).toBe(false)
    expect(isValidShortcutOverrides({ 'workspace.1': {} })).toBe(false)
    expect(isValidShortcutOverrides({ 'workspace.1': { enabled: 'yes' } })).toBe(false)
    expect(isValidShortcutOverrides({ 'workspace.1': { binding: { key: '1', meta: true } } })).toBe(false)
    expect(isValidShortcutOverrides(null)).toBe(false)
  })

  it('compares override sets independent of insertion order and signature shape', () => {
    const left: ShortcutOverrides = {
      'workspace.1': { enabled: false },
      'focus.up': { binding: chord('k', { alt: true }) },
    }
    const right: ShortcutOverrides = {
      'focus.up': { binding: chord('k', { alt: true }) },
      'workspace.1': { enabled: false },
    }
    expect(shortcutOverridesEqual(left, right)).toBe(true)
    expect(shortcutOverridesEqual(left, { 'workspace.1': { enabled: false } })).toBe(false)
    expect(shortcutSignature(chord('K', { meta: true }))).not.toBe(shortcutSignature(chord('k', { meta: true })))
  })

  it('yields typing surfaces only to the + and - commands, never to switching', () => {
    expect(shortcutYieldsToTypingSurface('pane.fullscreen')).toBe(true)
    expect(shortcutYieldsToTypingSurface('pane.collapse')).toBe(true)
    for (const action of [
      'focus.up',
      'focus.down',
      'focus.left',
      'focus.right',
      'workspace.1',
      'workspace.9',
      'workspace.previous',
      'workspace.next',
    ] as const) {
      expect(shortcutYieldsToTypingSurface(action)).toBe(false)
    }
  })
})
