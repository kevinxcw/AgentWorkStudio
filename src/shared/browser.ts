/** Shared contracts for the workbench's local, externally rendered browser. */

export type BrowserEngineStatus = 'starting' | 'ready' | 'failed'

export interface BrowserDialogState {
  type: 'alert' | 'confirm' | 'prompt' | 'beforeunload'
  message: string
  defaultPrompt?: string
}

/** Latest state pushed by the Host for one workbench browser pane. */
export interface BrowserViewState {
  status: BrowserEngineStatus
  /** Human-readable renderer identity, for example Microsoft Edge 159. */
  engine: string
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  error: string | null
  dialog: BrowserDialogState | null
}

export interface BrowserFramePayload {
  /** Base64 JPEG from Chromium's Page.startScreencast. */
  data: string
  width: number
  height: number
}

export type BrowserStreamEvent =
  | { type: 'state'; state: BrowserViewState }
  | { type: 'frame'; frame: BrowserFramePayload }
  | { type: 'popup'; url: string }

export type BrowserMouseButton = 'none' | 'left' | 'middle' | 'right' | 'back' | 'forward'
export type BrowserKeyEventType = 'keyDown' | 'rawKeyDown' | 'keyUp'

/**
 * CDP-shaped input, batched over the authenticated local route. The browser
 * surface sends only user input for its own pane; no keyboard device or OS
 * automation capability is exposed.
 */
export type BrowserInputEvent =
  | {
      kind: 'mouse'
      type: 'mouseMoved' | 'mousePressed' | 'mouseReleased' | 'mouseWheel'
      x: number
      y: number
      button?: BrowserMouseButton
      buttons?: number
      clickCount?: number
      modifiers?: number
      deltaX?: number
      deltaY?: number
    }
  | {
      kind: 'key'
      type: BrowserKeyEventType
      key: string
      code: string
      text?: string
      unmodifiedText?: string
      windowsVirtualKeyCode?: number
      nativeVirtualKeyCode?: number
      modifiers?: number
      autoRepeat?: boolean
      location?: number
      isKeypad?: boolean
    }
  | { kind: 'text'; text: string }
  | { kind: 'composition'; text: string; selectionStart?: number; selectionEnd?: number }
  | { kind: 'composition-clear' }

export interface BrowserHistoryEntry {
  id: string
  url: string
  title: string
  visitedAt: number
}

/** Password managers list this metadata; secrets never appear in this shape. */
export interface BrowserCredentialSummary {
  id: string
  origin: string
  username: string
  updatedAt: number
}

/** A login read from the current page and held in Host memory until confirmed. */
export interface BrowserLoginCandidate {
  token: string
  origin: string
  username: string
}

export interface BrowserCookieRecord {
  id: string
  name: string
  value: string
  domain: string
  path: string
  secure: boolean
  httpOnly: boolean
  session: boolean
  expires?: number
  sameSite?: string
  size: number
}

export type BrowserClearCategory = 'history' | 'passwords' | 'cookies' | 'site-data' | 'cache'

/**
 * HTTPS credentials are scoped to an exact origin. Loopback HTTP is included
 * because Chromium treats localhost as a secure context and it lets local
 * development sites be used without weakening ordinary HTTP sites.
 */
export function browserCredentialOrigin(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.username !== '' || parsed.password !== '') return null
  if (parsed.protocol === 'https:') return parsed.origin
  if (
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]' ||
      parsed.hostname === '::1')
  ) {
    return parsed.origin
  }
  return null
}
