import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import Ajv2020Module from 'ajv/dist/2020'
import addFormatsModule from 'ajv-formats'
import { db, useDatabase, type Measurement, type Phase } from './db'
import * as data from './data'
import { fromContractPhaseDoc, toContractPhaseDoc, type ContractPhaseDoc } from './contract'
import { activityLine, cardioWeekly, missing, result, valueAt, weeks } from './phases'

const Ajv2020 = ((Ajv2020Module as unknown as { default?: unknown }).default ?? Ajv2020Module) as typeof Ajv2020Module
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as typeof addFormatsModule
const read = (name: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../docs/contracts/${name}`, import.meta.url)), 'utf-8'))
const ajv = new Ajv2020({ allErrors: true, strict: false })
addFormats(ajv)
const valid = ajv.compile(read('phase.schema.json'))
const who = { userId: '00000000-0000-4000-8000-000000000001', deviceId: 'test-1' }

let n = 0
beforeEach(() => { useDatabase(`f${n++}`) })

const base: data.PhaseInput = {
  type: 'cut', status: 'ongoing', start: '2026-11-03', end: null, goal: '−4 kg',
  kcal: 2200, protein: 160, fat: 65, carbs: 240, paceTarget: -0.5,
  steps: 9000, strengthPerWeek: 3, cardioPerWeek: 2, cardioMin: 30, cardioIntensity: 'vigorous', otherActivity: 'rower',
  planId: null, note: '',
}
const ph = (patch: Partial<Phase> = {}): Phase => ({ ...base, id: 'p', createdAt: '', updatedAt: '', ...patch })
const ms = (rows: [string, Record<string, number>][]): Measurement[] =>
  rows.map(([date, v], i) => ({ id: `m${i}`, date, note: '', createdAt: '', updatedAt: '', values: Object.entries(v).map(([metric, value]) => ({ metric, value, unit: '' })) }))

describe('fazy (trener.phase/1)', () => {
  it('eksport przechodzi schemat, przykład z repo też, a mapowanie wraca bez strat', async () => {
    const p = await data.savePhase(null, base)
    const doc = toContractPhaseDoc(p, who)
    expect(valid(doc) ? [] : valid.errors).toEqual([])
    expect(valid(read('example-phase.json')) ? [] : valid.errors).toEqual([])
    const back = fromContractPhaseDoc(doc, p)
    expect(back).toEqual({ ...p, deletedAt: null })
    const del = toContractPhaseDoc({ ...p, deletedAt: 'x' }, who)
    expect(valid(del)).toBe(true)
    expect(fromContractPhaseDoc(del as ContractPhaseDoc, p).deletedAt).toBeTruthy()
  })

  it('trwa jedna faza: nowa trwająca kończy poprzednią w dniu swojego startu, ze śladem', async () => {
    const a = await data.savePhase(null, base)
    const b = await data.savePhase(null, { ...base, type: 'maintenance', start: '2026-12-15' })
    const old = (await db.phases.get(a.id))!
    expect([old.status, old.end, old.rev]).toEqual(['done', '2026-12-15', 2])
    expect((await db.phases.get(b.id))!.status).toBe('ongoing')
    const log = await db.changes.where('entityId').equals(a.id).toArray()
    expect(log.map((c) => c.reason)).toEqual(['rozpoczęto nową fazę'])
  })

  it('walidacja: daty, koniec przed startem, zakończona bez końca; trwająca nie ma końca', async () => {
    await expect(data.savePhase(null, { ...base, start: null })).rejects.toThrow('startu')
    await expect(data.savePhase(null, { ...base, status: 'done', end: null })).rejects.toThrow('końca')
    await expect(data.savePhase(null, { ...base, status: 'done', end: '2026-10-01' })).rejects.toThrow('przed')
    const planned = await data.savePhase(null, { ...base, status: 'planned', start: null })
    expect(planned.start).toBeNull()
    const p = await data.savePhase(null, { ...base, end: '2026-12-01' })
    expect(p.end).toBeNull()
  })

  it('poprawka = rev+1 i wpis w historii; usunięcie miękkie', async () => {
    const p = await data.savePhase(null, base)
    const q = await data.savePhase(p.id, { ...base, kcal: 2100 })
    expect([q.rev, q.kcal]).toEqual([2, 2100])
    const log = await db.changes.where('entityId').equals(p.id).toArray()
    expect([(log[0].before as Phase).kcal, (log[0].after as Phase).kcal]).toEqual([2200, 2100])
    await data.deletePhase(p.id)
    expect(await data.phasesAll()).toEqual([])
    expect((await db.phases.get(p.id))!.rev).toBe(3)
  })

  it('eksport i import zawierają fazy', async () => {
    await data.savePhase(null, base)
    const dump = await data.exportAll()
    useDatabase(`f${n++}`)
    expect((await data.importAll(dump)).phases).toBe(1)
  })
})

describe('wynik fazy z pomiarów (F7)', () => {
  const list = ms([['2026-10-30', { waga: 80 }], ['2026-11-10', { waga: 79, pas: 86 }], ['2026-12-01', { waga: 77.5, pas: 84 }], ['2026-12-20', { waga: 77 }]])

  it('tygodnie: do końca albo do dziś, planowana bez startu = brak', () => {
    expect(weeks(ph(), '2026-12-18')).toBe(6.4)
    expect(weeks(ph({ status: 'done', end: '2026-11-17' }), '2026-12-18')).toBe(2)
    expect(weeks(ph({ status: 'planned', start: null }), '2026-12-18')).toBeNull()
    expect(weeks(ph({ start: '2027-01-05', status: 'planned' }), '2026-12-18')).toBeNull()
  })

  it('start = ostatni pomiar do dnia startu; brak → pierwszy do 7 dni po', () => {
    expect(valueAt(list, 'waga', '2026-11-03')).toEqual({ value: 80, date: '2026-10-30' })
    const pas = result(ph({ status: 'done', end: '2026-12-10' }), list, 'pas')!
    expect([pas.start.date, pas.end.date, pas.change]).toEqual(['2026-11-10', '2026-12-01', -2])
    expect(result(ph({ start: '2026-11-01', status: 'done', end: '2026-12-10' }), list, 'pas')).toBeNull()   // pierwszy pas 9 dni po starcie
  })

  it('trwająca: koniec = najnowszy pomiar; zakończona: do dnia końca; tempo na odstępie pomiarów', () => {
    const now = result(ph(), list, 'waga')!
    expect([now.end.value, now.change]).toEqual([77, -3])
    expect(now.perWeek).toBe(Math.round((-3 / (51 / 7)) * 100) / 100)
    const done = result(ph({ status: 'done', end: '2026-12-10' }), list, 'waga')!
    expect([done.end.value, done.change]).toEqual([77.5, -2.5])
    expect(result(ph({ start: '2026-12-21' }), list, 'waga')).toBeNull()   // nic nowszego niż pomiar startowy
  })

  it('aktywność: minuty intensywne liczą się podwójnie; braki jak w arkuszu', () => {
    expect(cardioWeekly(ph())).toBe(120)
    expect(cardioWeekly(ph({ cardioIntensity: 'moderate' }))).toBe(60)
    expect(activityLine(ph())).toBe(`${(9000).toLocaleString('pl-PL')} kroków, 3× siłownia, 2× kardio (120 min/tydz.), rower`)
    expect(missing(ph())).toEqual([])
    expect(missing(ph({ kcal: null, fat: null, paceTarget: null, steps: null, strengthPerWeek: null, cardioPerWeek: null })))
      .toEqual(['kcal', 'makro', 'plan tempa', 'aktywność'])
    expect(missing(ph({ type: 'break', kcal: null }))).toEqual([])
    expect(missing(ph({ status: 'done', kcal: null }))).toEqual([])
  })
})
