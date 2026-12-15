import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'csv-parse/sync'
import { expect, it } from 'vitest'
import { autoMapStatement } from './autoMap'
import { normaliseRows } from './csvNormalise'

it('maps HDFC credit card amounts separately from reward points and credits Cr payments', () => {
  const filename = 'sample-hdfc-credit-card.csv'
  const rows = parse(
    readFileSync(join(__dirname, '../../../fixtures', filename), 'utf8')
  ) as string[][]
  const result = autoMapStatement(rows, filename)
  expect(result.confident).toBe(true)
  expect(result.accountType).toBe('credit_card')
  expect(result.mapping).toMatchObject({
    dateColumn: 0,
    dateOrder: 'dmy',
    descriptionColumn: 1,
    amountColumn: 3,
    amountMode: 'signed',
    positiveMeans: 'outflow'
  })
  expect(result.parseRate).toBe(1)
  const { rows: parsed } = normaliseRows(rows, result.mapping, 2)
  expect(parsed.map(({ date, amountMinor }) => [date, amountMinor])).toEqual([
    ['2026-04-17', -120450],
    ['2026-04-18', -21575],
    ['2026-04-20', 142025],
    ['2026-04-21', -8000]
  ])
})
