import { mathjax } from 'mathjax-full/js/mathjax.js'
import { TeX } from 'mathjax-full/js/input/tex.js'
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js'
import { SVG } from 'mathjax-full/js/output/svg.js'
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js'
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js'
import { SafeHandler } from 'mathjax-full/js/ui/safe/SafeHandler.js'

export interface MathRenderResult {
  html: string
  error?: string
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function decodeBasicEntities(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
}

let renderer:
  | {
      adaptor: ReturnType<typeof liteAdaptor>
      document: ReturnType<typeof mathjax.document>
    }
  | null = null

function mathRenderer() {
  if (renderer) return renderer
  const adaptor = liteAdaptor()
  const handler = RegisterHTMLHandler(adaptor)
  // Filter unsafe URLs/classes/styles before SVG generation. `require` and
  // `autoload` are omitted so a formula cannot load external TeX extensions.
  SafeHandler(handler)
  const packages = AllPackages.filter(
    (name) => !['require', 'autoload', 'html'].includes(name),
  )
  const tex = new TeX({ packages, processEscapes: true })
  const svg = new SVG({ fontCache: 'none' })
  const document = mathjax.document('', {
    InputJax: tex,
    OutputJax: svg,
    safeOptions: { allow: { URLs: 'none', styles: 'safe', classes: 'safe', cssIDs: 'safe' } },
  })
  renderer = { adaptor, document }
  return renderer
}

const cache = new Map<string, MathRenderResult>()
const MAX_MATH_CACHE = 500

/**
 * Render a TeX fragment synchronously to inline SVG. MathJax's own safe
 * extension is active before output; formulas cannot add arbitrary links or
 * HTML. Errors are data, never exceptions that escape into the editor loop.
 */
export function renderMath(tex: string, display = false): MathRenderResult {
  const key = `${display ? 'D' : 'I'}:${tex}`
  const cached = cache.get(key)
  if (cached) return cached
  let result: MathRenderResult
  try {
    const { adaptor, document } = mathRenderer()
    const node = document.convert(tex, { display })
    const html = adaptor.outerHTML(node)
    const errorMatch = /data-mjx-error="([^"]*)"/.exec(html)
    result = errorMatch
      ? { html, error: decodeBasicEntities(errorMatch[1]) || 'LaTeX 语法错误' }
      : { html }
    document.clear()
  } catch (error) {
    result = {
      html: `<span class="md-math-error">${escapeHtml(tex)}</span>`,
      error: error instanceof Error ? error.message : String(error),
    }
  }
  cache.set(key, result)
  if (cache.size > MAX_MATH_CACHE) {
    const oldest = cache.keys().next().value as string | undefined
    if (oldest !== undefined) cache.delete(oldest)
  }
  return result
}

export function clearMathCache(): void {
  cache.clear()
}
