import type { SpreadsheetSheet, SpreadsheetWorkbook } from '../shared/types.js'

/** Keep a single huge sheet from turning the renderer IPC payload into a stall. */
const MAX_ROWS_PER_SHEET = 5000
const MAX_COLUMNS_PER_SHEET = 200
const MAX_CELLS_PER_SHEET = 200_000
const MAX_CELL_TEXT = 4000

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return ''
    const pad = (part: number) => String(part).padStart(2, '0')
    // read-excel-file represents Excel date serials as UTC instants. Using UTC
    // accessors avoids shifting a date-only cell to the previous/next day.
    const date = `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`
    return value.getUTCHours() === 0 && value.getUTCMinutes() === 0 && value.getUTCSeconds() === 0
      ? date
      : `${date} ${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}`
  }
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  const text = String(value)
  return text.length > MAX_CELL_TEXT ? `${text.slice(0, MAX_CELL_TEXT)}…` : text
}

/**
 * Parse an XLSX workbook on the Host and produce plain display strings only.
 * No formula is evaluated, no HTML is returned to the renderer, and macros are
 * never opened because this parser reads workbook data rather than executing it.
 */
export async function readSpreadsheetPreview(buffer: Buffer): Promise<SpreadsheetWorkbook> {
  const { default: readXlsxFile } = await import('read-excel-file/node')
  const parsed = await readXlsxFile(buffer)
  let truncated = false
  const sheets: SpreadsheetSheet[] = parsed.map(({ sheet, data }) => {
    const sourceRowCount = data.length
    let sourceColumnCount = 0
    for (const row of data) sourceColumnCount = Math.max(sourceColumnCount, row.length)
    const maxRows = Math.min(
      sourceRowCount,
      MAX_ROWS_PER_SHEET,
      Math.max(1, Math.floor(MAX_CELLS_PER_SHEET / Math.max(1, Math.min(sourceColumnCount, MAX_COLUMNS_PER_SHEET)))),
    )
    const columnCount = Math.min(sourceColumnCount, MAX_COLUMNS_PER_SHEET)
    const rows = data.slice(0, maxRows).map((row) => {
      const display: string[] = []
      for (let column = 0; column < columnCount; column++) display.push(formatCell(row[column]))
      return display
    })
    const sheetTruncated = maxRows < sourceRowCount || columnCount < sourceColumnCount
    if (sheetTruncated) truncated = true
    return {
      name: sheet,
      rows,
      rowCount: sourceRowCount,
      columnCount: sourceColumnCount,
      truncated: sheetTruncated,
    }
  })
  return { sheets, totalSheets: sheets.length, truncated }
}
