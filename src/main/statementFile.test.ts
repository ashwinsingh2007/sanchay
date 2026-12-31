import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { utils, write, type WorkSheet } from 'xlsx'
import { autoMapStatement } from '../shared/domain/autoMap'
import { normaliseRows } from '../shared/domain/csvNormalise'
import type { Db } from './db/client'
import { quickImport } from './importer'
import { readStatement } from './statementFile'

vi.mock('electron', () => ({ safeStorage: {} }))
vi.mock('./repository', () => ({ getSettings: () => ({ primaryCurrency: 'INR' }) }))

const db = {} as Db

function workbook(type: 'xls' | 'xlsx', first: WorkSheet): Uint8Array {
  const book = utils.book_new()
  utils.book_append_sheet(book, first, 'Statement')
  utils.book_append_sheet(book, utils.aoa_to_sheet([['Ignore this sheet']]), 'Notes')
  return new Uint8Array(write(book, { type: 'array', bookType: type }))
}

describe('Excel statement import', () => {
  it.each(['xls', 'xlsx'] as const)(
    'maps the first %s sheet and checks the running balance',
    async (type) => {
      const first = utils.aoa_to_sheet([
        ['Account statement'],
        [],
        ['Date', 'Description', 'Debit', 'Credit', 'Balance'],
        [45293, ' Deposit ', null, 1000.25, 1000.25],
        [45294, 'Tea, toast', 15.75, null, 984.5],
        [45295, 'Refund', null, 4.25, 988.75],
        [45296, 'Bus', 20, null, 968.75]
      ])
      for (const row of [4, 5, 6, 7]) first[`A${row}`].z = 'm/d/yy'
      first.D4.z = '0' // The displayed value hides the paise.
      const filename = `Demo_Statement.${type.toUpperCase()}`
      const data = workbook(type, first)
      const result = await readStatement(db, { filename, data })
      expect(result.status).toBe('ok')
      if (result.status !== 'ok') return
      expect(result.transactionLines).toBe(4)
      expect(result.csv).toMatchObject({
        filename,
        fileHash: createHash('sha256').update(data).digest('hex'),
        format: 'excel',
        suggestedHeaderRow: 1
      })
      const { rows } = result.csv
      expect(rows).toHaveLength(6)
      expect(rows[2]).toEqual(['2024-01-02', 'Deposit', '', '1000.25', '1000.25'])
      const auto = autoMapStatement(rows, filename)
      expect(auto).toMatchObject({ confident: true, accountName: 'Demo', parsedRows: 4 })
      const parsed = normaliseRows(rows, auto.mapping, 2)
      expect(parsed.rows.map((r) => r.amountMinor)).toEqual([100025, -1575, 425, -2000])
      expect(parsed.rows[1]).toMatchObject({ description: 'Tea, toast', balanceMinor: 98450 })
    }
  )

  it('recognises whole and fractional debits without a balance column', async () => {
    const sheet = utils.aoa_to_sheet([
      ['Date', 'Description', 'Amount', 'Reference'],
      ['2024-01-01', 'Bus', -5, 1234567],
      ['2024-01-02', 'Ticket', -6.5, 1234568],
      ['2024-01-03', 'Tea', -7, 1234569]
    ])
    const data = workbook('xlsx', sheet)
    const result = await readStatement(db, { filename: 'debits.xlsx', data })
    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.transactionLines).toBe(3)
    expect(result.csv.rows[1]!.slice(2)).toEqual(['-5.00', '1234567'])
    expect(result.csv.rows[2]![2]).toBe('-6.50')
  })

  it('keeps a balance mismatch for manual review', async () => {
    const rows = [
      ['Date', 'Description', 'Amount', 'Balance'],
      ['2024-01-01', 'Deposit', '25.00', '25.00'],
      ['2024-01-02', 'Tea', '-5.00', '30.00'],
      ['2024-01-03', 'Travel', '-3.00', '30.00'],
      ['2024-01-04', 'Bus', '-2.00', '30.00']
    ]
    const filename = 'demo.xlsx'
    const data = workbook('xlsx', utils.aoa_to_sheet(rows))
    const result = await readStatement(db, { filename, data })
    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    const review = await quickImport(db, result.csv)
    expect(review.status).toBe('needs_review')
  })

  it('refuses a partial import when the last transaction is beyond the row limit', async () => {
    const sheet = utils.aoa_to_sheet([['Date', 'Description', 'Amount']])
    utils.sheet_add_aoa(sheet, [['2024-01-03', 'Tea', -5]], { origin: 'A200004' })
    const data = workbook('xlsx', sheet)
    expect(await readStatement(db, { filename: 'long.xlsx', data })).toMatchObject({
      status: 'unreadable',
      reason: expect.stringContaining('rows')
    })
  })

  it('reports empty and damaged workbooks as unreadable', async () => {
    const filename = 'demo.xlsx'
    for (const data of [workbook('xlsx', utils.aoa_to_sheet([])), new Uint8Array([80, 75, 3, 4])]) {
      expect(await readStatement(db, { filename, data })).toMatchObject({ status: 'unreadable' })
    }
  })

  it('still checks whether the first sheet is a statement', async () => {
    const data = workbook(
      'xls',
      utils.aoa_to_sheet([
        ['Item', 'Quantity'],
        ['Pencils', 20]
      ])
    )
    expect(await readStatement(db, { filename: 'inventory.xls', data })).toMatchObject({
      status: 'not_statement'
    })
  })
})
