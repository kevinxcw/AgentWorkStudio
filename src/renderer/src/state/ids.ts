let counter = 0

export function newId(prefix: string): string {
  counter += 1
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2, 10)
  return `${prefix}-${random}-${counter.toString(36)}`
}

/** Tests use this only to make assertions/readable snapshots deterministic. */
export function resetIdCounter(): void {
  counter = 0
}
