export interface TextRange {
  from: number
  to: number
}

export interface MathRange extends TextRange {
  contentFrom: number
  contentTo: number
  display: boolean
  /** Display math occupying whole lines is replaced as a block widget. */
  block: boolean
}

function lineStartAt(source: string, pos: number): number {
  return source.lastIndexOf('\n', pos - 1) + 1
}

function lineEndAt(source: string, pos: number): number {
  const newline = source.indexOf('\n', pos)
  return newline < 0 ? source.length : newline
}

function mergeRanges(ranges: TextRange[]): TextRange[] {
  const sorted = ranges
    .filter((range) => Number.isFinite(range.from) && Number.isFinite(range.to) && range.to > range.from)
    .map((range) => ({ from: Math.max(0, range.from), to: range.to }))
    .sort((left, right) => left.from - right.from || right.to - left.to)
  const merged: TextRange[] = []
  for (const range of sorted) {
    const previous = merged[merged.length - 1]
    if (previous && range.from <= previous.to) previous.to = Math.max(previous.to, range.to)
    else merged.push(range)
  }
  return merged
}

function rangeContaining(ranges: TextRange[], pos: number): TextRange | undefined {
  let low = 0
  let high = ranges.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    const candidate = ranges[middle]
    if (pos < candidate.from) high = middle - 1
    else if (pos >= candidate.to) low = middle + 1
    else return candidate
  }
  return undefined
}

/**
 * Find `$...$` and `$$...$$` in raw Markdown. `excluded` are parser-owned code
 * and link-destination ranges, so an opening delimiter there is never treated
 * as math. Once an opening delimiter is found, its contents are consumed as
 * one math unit, mirroring markdown-it's inline rule.
 */
export function findMathRanges(source: string, excluded: TextRange[] = []): MathRange[] {
  const blocked = mergeRanges(excluded)
  const ranges: MathRange[] = []
  let cursor = 0
  while (cursor < source.length) {
    const owner = rangeContaining(blocked, cursor)
    if (owner) {
      cursor = owner.to
      continue
    }
    if (source[cursor] === '\\') {
      cursor += 2
      continue
    }
    if (source[cursor] !== '$') {
      cursor++
      continue
    }

    let run = 0
    while (source[cursor + run] === '$') run++
    if (run === 1) {
      if (cursor + 1 >= source.length || /\s/.test(source[cursor + 1])) {
        cursor++
        continue
      }
      let close = -1
      for (let probe = cursor + 1; probe < source.length; probe++) {
        const character = source[probe]
        if (character === '\\') {
          probe++
          continue
        }
        if (character === '\n') break
        if (character === '$') {
          if (probe > cursor + 1 && !/\s/.test(source[probe - 1])) {
            close = probe
            break
          }
        }
      }
      if (close >= 0) {
        ranges.push({
          from: cursor,
          to: close + 1,
          contentFrom: cursor + 1,
          contentTo: close,
          display: false,
          block: false,
        })
        cursor = close + 1
      } else {
        cursor++
      }
      continue
    }

    if (run === 2) {
      let close = -1
      for (let probe = cursor + 2; probe < source.length; probe++) {
        const character = source[probe]
        if (character === '\\') {
          probe++
          continue
        }
        if (character === '$' && source[probe + 1] === '$') {
          close = probe
          break
        }
      }
      if (close >= 0) {
        const content = source.slice(cursor + 2, close)
        const block = source.slice(lineStartAt(source, cursor), cursor).trim() === ''
          && source.slice(close + 2, lineEndAt(source, close + 2)).trim() === ''
        if (content.trim()) {
          ranges.push({
            from: cursor,
            to: close + 2,
            contentFrom: cursor + 2,
            contentTo: close,
            display: true,
            block,
          })
          cursor = close + 2
          continue
        }
      }
    }
    cursor += Math.max(1, run)
  }
  return ranges
}

export function activeMathRange(
  ranges: MathRange[],
  selection: { from: number; to: number },
): MathRange | undefined {
  return ranges.find((range) => selection.from <= range.to && selection.to >= range.from)
}
