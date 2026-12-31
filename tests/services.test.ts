import { describe, expect, it } from 'vitest'
import { createServiceContext, readService } from '../src/client/services'

describe('DSH client service access', () => {
  it('resolves services through ctx.get when direct property access is inactive', () => {
    const sessions = { list: { getSnapshot: () => ({ ids: [] }) } }
    const ctx = new Proxy(
      { get: (name: string) => (name === 'sessions' ? sessions : undefined) },
      {
        get(target, prop) {
          if (prop === 'get') return target.get
          throw new Error('cannot get required service "sessions" in inactive context')
        },
      },
    )
    expect(readService(ctx, 'sessions')).toBe(sessions)
    const services = createServiceContext(ctx)
    expect(services.sessions).toBe(sessions)
    expect(services.get('sessions')).toBe(sessions)
    expect(services.sessions.list.getSnapshot().ids).toEqual([])
    expect(services.get('missing')).toBeUndefined()
  })

  it('keeps the property fallback for legacy contexts and test doubles', () => {
    const legacies = {
      sessions: { value: 1 },
      layout: { selectPanel: () => undefined },
    }
    expect(readService(legacies, 'sessions')).toEqual({ value: 1 })
    const services = createServiceContext(legacies)
    expect(services.sessions).toEqual({ value: 1 })
    expect(services.layout).toBe(legacies.layout)
    expect(services.missing).toBeUndefined()
  })
})
