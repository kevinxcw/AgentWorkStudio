export type DshEmbedMode = 'session' | 'sessions'

export function isLoopbackDshUrl(value: string): boolean {
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    const host = url.hostname.replace(/^\[|\]$/g, '')
    return host === '127.0.0.1' || host === 'localhost' || host === '::1'
  } catch {
    return false
  }
}

/**
 * DSH's layout puts the sidebar, conversation, rightbar, a bottom row, the
 * modal overlay and a resize handle in one CSS grid. The webview keeps all
 * of DSH's own UI and state; this stylesheet only hides the regions that do
 * not belong to this particular workbench pane.
 *
 * Hash-prefixed CSS-module class names can change between DSH builds, so the
 * script discovers the current names from the live frame and selects those
 * classes instead of hard-coding a build's hash. The overlay layer is left
 * alone so DSH dialogs, approvals and onboarding still work.
 */
export function dshEmbedScript(mode: DshEmbedMode): string {
  const modeLiteral = JSON.stringify(mode)
  return `
(() => {
  const MODE = ${modeLiteral};
  const STYLE_ID = 'agent-work-studio-dsh-embed-style';
  const escape = (value) => (window.CSS && CSS.escape) ? CSS.escape(value) : String(value).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&');
  const apply = () => {
    const frame = document.querySelector('[data-plugin="@deepseek-ai/dsh-client-ui-layout"][data-slot="root"] > div');
    if (!frame) return false;
    const kids = Array.from(frame.children);
    const classes = {};
    const suffixes = ['sidebarCol', 'centerCol', 'rightbarCol', 'bottomRow', 'handle', 'drawerMask', 'leadingSeat'];
    for (const kid of kids) {
      for (const cls of Array.from(kid.classList)) {
        for (const suffix of suffixes) {
          if (cls.endsWith('_' + suffix)) classes[suffix] = cls;
        }
      }
    }
    let frameClass = null;
    for (const cls of Array.from(frame.classList)) {
      if (cls.endsWith('_frame')) { frameClass = cls; break; }
    }
    if (!frameClass && frame.classList.length) frameClass = frame.classList[0];
    if (!frameClass) return false;
    const f = '.' + escape(frameClass);
    const hide = (suffix) => classes[suffix] ? (f + ' .' + escape(classes[suffix]) + ' { display: none !important; }') : '';
    const styleFor = (suffix, declarations) => classes[suffix]
      ? (f + ' .' + escape(classes[suffix]) + ' { ' + declarations + ' }')
      : '';
    let css = '';
    if (MODE === 'session') {
      css += f + ' { grid-template-columns: 0px minmax(0px, 1fr) 0px !important; }';
      css += hide('sidebarCol') + hide('rightbarCol') + hide('bottomRow') + hide('handle');
      css += hide('drawerMask') + hide('leadingSeat');
      // At narrow widths DSH switches to a mobile drawer. A workbench session
      // pane is still a desktop session view, so keep its conversation column
      // laid out normally even in a small pane.
      css += styleFor('centerCol', 'display: flex !important; visibility: visible !important; min-width: 0 !important;');
    } else {
      css += f + ' { grid-template-columns: minmax(0px, 1fr) 0px 0px !important; }';
      css += hide('centerCol') + hide('rightbarCol') + hide('bottomRow') + hide('handle');
      css += hide('drawerMask') + hide('leadingSeat');
      // DSH's sidebar is an off-canvas drawer under its narrow breakpoint.
      // The session-list pane has no other main area, so promote the native
      // DSH navigation sidebar back into normal flow instead of reimplementing
      // a session list.
      css += styleFor(
        'sidebarCol',
        'display: block !important; visibility: visible !important; position: static !important; transform: none !important; inset: auto !important; width: 100% !important; max-width: none !important; opacity: 1 !important; pointer-events: auto !important;'
      );
    }
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement('style');
      style.id = STYLE_ID;
      (document.head || document.documentElement).appendChild(style);
    }
    if (style.textContent !== css) style.textContent = css;
    return true;
  };
  let attempts = 0;
  if (apply()) return true;
  const timer = setInterval(() => {
    if (apply() || ++attempts > 120) clearInterval(timer);
  }, 250);
  return true;
})()
`
}

export const READ_CURRENT_DSH_SESSION = `
(() => {
  try {
    const raw = localStorage.getItem('dsh.sessions.current');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.sessionId === 'string' ? parsed.sessionId : null;
  } catch (_) {
    return null;
  }
})()
`

export function selectDshSessionScript(sessionId: string): string {
  const stored = JSON.stringify({ sessionId })
  return `
(() => {
  localStorage.setItem('dsh.sessions.current', ${JSON.stringify(stored)});
  location.reload();
  return true;
})()
`
}

export function installDshStorageReloadScript(): string {
  return `
(() => {
  if (window.__agentWorkStudioStorageReloadInstalled) return true;
  window.__agentWorkStudioStorageReloadInstalled = true;
  window.addEventListener('storage', (event) => {
    if (event.key === 'dsh.sessions.current') location.reload();
  });
  return true;
})()
`
}
