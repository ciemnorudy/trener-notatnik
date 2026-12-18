import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import Ajv2020Module from 'ajv/dist/2020'
import addFormatsModule from 'ajv-formats'
import { db, useDatabase } from './db'
import * as data from './data'
import { toContractMeasurementDoc } from './contract'
import { checkValue, summary } from './metrics'

const Ajv2020 = ((Ajv2020Module as unknown as { default?: unknown }).default ?? Ajv2020Module) as typeof Ajv2020Module
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as typeof addFormatsModule
const schema = (name: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../docs/contracts/${name}`, import.meta.url)), 'utf-8'))
const ajv = new Ajv2020({ allErrors: true, strict: false })
addFormats(ajv)
const valid = ajv.compile(schema('measurement.schema.json'))
const who = { userId: '00000000-0000-4000-8000-000000000001', deviceId: 'test-1' }

let n = 0
beforeEach(() => { useDatabase(`m${n++}`) })

const day = (date: string, waga: number, extra: { metric: string; value: number; unit: string; label?: string }[] = []) =>
  data.saveMeasurement(null, { date, values: [{ metric: 'waga', value: waga, unit: 'kg' }, ...extra], note: '' })

describe('pomiary ciała (trener.measurement/1)', () => {
  it('eksport przechodzi schemat, przykład z repo też; miara własna niesie nazwę', async () => {
    const m = await day('2026-12-09', 77.3, [{ metric: 'x_bmr', value: 1705, unit: 'kcal', label: 'BMR' }])
    const doc = toContractMeasurementDoc(m, who)
    expect(valid(doc) ? [] : valid.errors).toEqual([])
    expect(doc.values[1]).toEqual({ metric: 'x_bmr', value: 1705, unit: 'kcal', label: 'BMR' })
    expect(valid(schema('example-measurement.json')) ? [] : valid.errors).toEqual([])
  })

  it('bez wyników albo bez daty — błąd; puste pola pomijane', async () => {
    await expect(data.saveMeasurement(null, { date: '2026-12-09', values: [], note: 'x' })).rejects.toThrow(/co najmniej jeden/)
    await expect(data.saveMeasurement(null, { date: '', values: [{ metric: 'waga', value: 70, unit: 'kg' }], note: '' })).rejects.toThrow(/datę/)
    const m = await data.saveMeasurement(null, { date: '2026-12-09', values: [{ metric: 'waga', value: 70, unit: 'kg' }, { metric: 'pas', value: NaN, unit: 'cm' }], note: '' })
    expect(m.values).toHaveLength(1)
  })

  it('poprawka = rev+1 i wpis w historii; usunięcie = ślad, nie kasowanie', async () => {
    const m = await day('2026-12-09', 77.3)
    const fixed = await data.saveMeasurement(m.id, { date: '2026-12-09', values: [{ metric: 'waga', value: 77.8, unit: 'kg' }], note: 'poprawka' })
    expect(fixed.rev).toBe(2)
    await data.deleteMeasurement(m.id)
    expect((await db.measurements.get(m.id))).toMatchObject({ rev: 3, deletedAt: expect.any(String) })
    expect(await data.measurementsAsc()).toEqual([])
    expect(await db.changes.where('entityId').equals(m.id).count()).toBe(2)
  })

  it('pierwszy, ostatni, zmiana — jak kolumny C–E arkusza', async () => {
    await day('2026-12-16', 76.5, [{ metric: 'pas', value: 84, unit: 'cm' }])
    await day('2026-12-09', 77.3)
    const s = summary(await data.measurementsAsc())
    expect(s.find((x) => x.metric.id === 'waga')).toMatchObject({ first: 77.3, last: 76.5, n: 2, firstDate: '2026-12-09' })
    expect(s.find((x) => x.metric.id === 'pas')).toMatchObject({ first: 84, last: 84, n: 1 })
  })

  it('sygnał literówki: poza zakresem albo duży skok; nie blokuje', () => {
    expect(checkValue('waga', 773, 77.3)).toMatch(/Zwykle/)
    expect(checkValue('waga', 67.3, 77.3)).toMatch(/Poprzednio/)
    expect(checkValue('waga', 77.0, 77.3)).toBeNull()
    expect(checkValue('x_bmr', 99999, null)).toBeNull()
  })

  it('eksport i import kopii zawiera pomiary', async () => {
    await day('2026-12-09', 77.3)
    const dump = await data.exportAll()
    useDatabase(`m${n++}`)
    expect((await data.importAll(dump)).measurements).toBe(1)
    expect((await data.measurementsAsc())[0].values[0].value).toBe(77.3)
  })
})
