interface MermaidApi {
  initialize(config: Record<string, unknown>): void
  render(id: string, source: string): Promise<{ svg: string }>
}

// Bump the query when the vendored Mermaid major changes so a long-lived
// renderer does not combine the previous cached UMD with new call sites.
const MERMAID_ASSET_URL = '/agent-work-studio/assets/mermaid/mermaid.min.js?v=13.0.0'
let mermaidPromise: Promise<MermaidApi> | null = null
let renderQueue: Promise<void> = Promise.resolve()
let renderCounter = 0

function existingMermaid(): MermaidApi | null {
  const candidate = (globalThis as { mermaid?: Partial<MermaidApi> }).mermaid
  return typeof candidate?.initialize === 'function' && typeof candidate?.render === 'function'
    ? candidate as MermaidApi
    : null
}

function loadMermaid(): Promise<MermaidApi> {
  const existing = existingMermaid()
  if (existing) return Promise.resolve(existing)
  if (mermaidPromise) return mermaidPromise
  mermaidPromise = new Promise<MermaidApi>((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('当前环境不能加载 Mermaid。'))
      return
    }
    const script = document.createElement('script')
    script.src = MERMAID_ASSET_URL
    script.async = true
    script.dataset.awsMermaidLoader = 'true'
    script.addEventListener('load', () => {
      const loaded = existingMermaid()
      if (loaded) resolve(loaded)
      else reject(new Error('Mermaid 已加载，但没有提供渲染接口。'))
    })
    script.addEventListener('error', () => reject(new Error('本机 Mermaid 资源加载失败。')))
    document.head.appendChild(script)
  }).catch((error) => {
    mermaidPromise = null
    throw error
  })
  return mermaidPromise
}

function mermaidConfig(root: HTMLElement): Record<string, unknown> {
  const dark = typeof document !== 'undefined'
    && document.body.hasAttribute('data-ds-dark-theme')
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    theme: dark ? 'dark' : 'default',
    htmlLabels: false,
    suppressErrorRendering: true,
    fontFamily: getComputedStyle(root).fontFamily || 'sans-serif',
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function renderMermaidBlock(block: HTMLElement, signal: AbortSignal): Promise<void> {
  if (signal.aborted || !block.isConnected || block.dataset.mermaidRendered === 'true') return
  const source = (() => {
    try {
      return decodeURIComponent(block.dataset.awsMermaid ?? '')
    } catch {
      return block.dataset.awsMermaid ?? ''
    }
  })()
  const pending = block.querySelector<HTMLElement>('.md-mermaid-pending')
  try {
    const mermaid = await loadMermaid()
    if (signal.aborted || !block.isConnected) return
    mermaid.initialize(mermaidConfig(block))
    const id = `aws-mermaid-${Date.now()}-${++renderCounter}`
    const result = await mermaid.render(id, source)
    if (signal.aborted || !block.isConnected) return
    block.dataset.mermaidRendered = 'true'
    block.classList.add('is-rendered')
    block.innerHTML = result.svg
  } catch (error) {
    if (signal.aborted || !block.isConnected) return
    block.classList.add('is-error')
    pending?.remove()
    const message = document.createElement('div')
    message.className = 'md-mermaid-error'
    message.setAttribute('role', 'alert')
    message.textContent = `Mermaid 渲染失败：${messageOf(error).slice(0, 600)}`
    block.prepend(message)
  }
}

/**
 * Render every pending ```mermaid placeholder in root, sequentially because
 * Mermaid's internal temporary DOM ids are process-global. The returned promise
 * settles after this root's queue entry; aborted roots leave no stale SVG.
 */
export function hydrateMermaidBlocks(root: HTMLElement, signal: AbortSignal): Promise<void> {
  const blocks = Array.from(root.querySelectorAll<HTMLElement>('[data-aws-mermaid]'))
  if (blocks.length === 0) return Promise.resolve()
  let chain = renderQueue
  for (const block of blocks) {
    chain = chain
      .then(() => renderMermaidBlock(block, signal))
      .catch(() => undefined)
  }
  renderQueue = chain.catch(() => undefined)
  return chain
}
