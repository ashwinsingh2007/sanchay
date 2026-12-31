import { MAX_CELL_LENGTH, MAX_COLUMNS, MAX_ROWS } from './csv'

export function isExcelFile(filename: string): boolean {
  return /\.xlsx?$/i.test(filename)
}

// The statement check looks for two decimal places on signed amounts. Leave
// positive integers alone since they can also be references or compact dates.
const decimal = new Intl.NumberFormat('en-US', {
  useGrouping: false,
  minimumFractionDigits: 2,
  maximumFractionDigits: 20
})

function cellText(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'number' && (value < 0 || !Number.isInteger(value)))
    return decimal.format(value)
  return String(value ?? '')
    .trim()
    .slice(0, MAX_CELL_LENGTH)
}

/** Read only the first worksheet, keeping the same row shape and limits as CSV. */
export async function readExcelRows(data: Uint8Array): Promise<string[][]> {
  const { read, utils } = await import('xlsx')
  let book
  try {
    book = read(data, {
      type: 'array',
      sheets: 0,
      cellDates: true,
      cellFormula: false,
      cellHTML: false,
      cellText: false,
      sheetRows: MAX_ROWS + 1
    })
  } catch {
    throw new Error('This workbook couldn’t be read. Try saving the first sheet as CSV.')
  }

  const sheet = book.Sheets[book.SheetNames[0] ?? '']
  if (!sheet?.['!ref']) throw new Error('The first worksheet is empty.')
  const range = utils.decode_range(sheet['!ref'])
  // A sparse sheet may only reveal the truncated tail in its original range.
  if (range.e.r >= MAX_ROWS || sheet['!fullref'])
    throw new Error(`The first worksheet has more than ${MAX_ROWS.toLocaleString()} rows.`)
  range.e.c = Math.min(range.e.c, range.s.c + MAX_COLUMNS - 1)

  // Preserve blank debit/credit columns and unrounded values. Dates are calendar days.
  const rows = utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    range,
    defval: '',
    blankrows: false,
    raw: true,
    UTC: true
  })
  if (!rows.length) throw new Error('The first worksheet is empty.')
  return rows.map((row) => row.map(cellText))
}
