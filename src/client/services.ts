/**
 * Read a DSH client service without relying on a possibly shadowed Cordis
 * context. Cordis 4.3 can hand a plugin a traceable context whose direct
 * property access resolves through an inactive definition site once execution
 * moves into a microtask or event callback. `ctx.get()` resolves against the
 * live service store; the property fallback keeps older hosts and test doubles
 * working.
 */
export function readService<T = any>(ctx: any, name: string): T | undefined {
  if (!ctx) return undefined
  if (typeof ctx.get === 'function') {
    try {
      const value = ctx.get(name)
      if (value !== undefined && value !== null) return value as T
    } catch {
      // Fall through to older context shapes / test doubles.
    }
  }
  try {
    return ctx[name] as T | undefined
  } catch {
    return undefined
  }
}

/**
 * Context-shaped facade for long-lived controllers. Property reads resolve
 * live services through `readService`, while `get(name)` remains available for
 * optional services such as sidebarRight/webTerminals.
 */
export function createServiceContext(ctx: any): any {
  return new Proxy({}, {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined
      if (prop === 'get') {
        return (name: string) => readService(ctx, name)
      }
      return readService(ctx, prop)
    },
  })
}
