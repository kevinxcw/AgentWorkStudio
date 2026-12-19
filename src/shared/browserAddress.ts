/**
 * Address parsing shared by the browser window and state validation.
 *
 * The embedded browser only accepts HTTP(S). It deliberately rejects
 * credentials in URLs, local-file schemes and DSH's own origin so a web page
 * never shares this application's cookies or API surface.
 */
export const MAX_BROWSER_URL_LENGTH = 16 * 1024

export type BrowserAddressFailure =
  | 'empty'
  | 'invalid'
  | 'protocol'
  | 'credentials'
  | 'application-origin'

export type BrowserAddressResult =
  | { ok: true; url: string; title: string }
  | { ok: false; reason: BrowserAddressFailure }

/**
 * Parse an address-bar value. Bare host names become HTTPS addresses, as in
 * the shipped DSH right-Sidebar browser.
 */
export function parseBrowserAddress(
  input: string,
  applicationOrigin?: string,
): BrowserAddressResult {
  const trimmed = input.trim()
  if (trimmed === '') return { ok: false, reason: 'empty' }
  if (trimmed.length > MAX_BROWSER_URL_LENGTH) return { ok: false, reason: 'invalid' }
  const explicitScheme = /^[A-Za-z][A-Za-z\d+.-]*:(?!\d+(?:[/?#]|$))/u.test(trimmed)
  const candidate = explicitScheme ? trimmed : `https://${trimmed}`
  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, reason: 'credentials' }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, reason: 'protocol' }
  }
  if (applicationOrigin !== undefined && applicationOrigin !== 'null') {
    try {
      if (url.origin === new URL(applicationOrigin).origin) {
        return { ok: false, reason: 'application-origin' }
      }
    } catch {
      // An unavailable application origin cannot grant access to a target.
    }
  }
  return { ok: true, url: url.href, title: url.hostname }
}

/** A canonical HTTP(S) navigation URL safe to persist or hand to the OS. */
export function isSafeBrowserUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_BROWSER_URL_LENGTH) return false
  const parsed = parseBrowserAddress(value)
  return parsed.ok && parsed.url === value
}

/** Validate a URL received from DSH's browser bridge; malformed values are ignored. */
export function safeBrowserUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > MAX_BROWSER_URL_LENGTH) return undefined
  const parsed = parseBrowserAddress(value)
  return parsed.ok ? parsed.url : undefined
}

/** User-facing Chinese explanation for an address refusal. */
export function browserAddressMessage(reason: BrowserAddressFailure): string {
  switch (reason) {
    case 'empty':
      return '请输入网址。'
    case 'protocol':
      return '这里只打开 HTTP 或 HTTPS 网址。本地文件请使用文件窗口。'
    case 'credentials':
      return '请不要把用户名或密码写进网址；登录应在网页自己的表单中完成。'
    case 'application-origin':
      return '不能在工作台浏览器里打开 DSH 自身。'
    default:
      return '网址无效，请检查后重试。'
  }
}
