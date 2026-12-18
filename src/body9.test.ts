import { beforeEach, describe, expect, it } from 'vitest'
import { useDatabase, type Measurement } from './db'
import * as data from './data'
import { derived, suspects } from './metrics'
import { nutritionTimeline } from './phases'

let n = 0
beforeEach(() => { useDatabase(`b9-${n++}`) })

const ms = (rows: [string, Record<string, number>][]): Measurement[] =>
  rows.map(([date, v], i) => ({ id: `m${i}`, date, note: '', createdAt: '', updatedAt: '', values: Object.entries(v).map(([metric, value]) => ({ metric, value, unit: '' })) }))

describe('BMI i FFMI (F4.7)', () => {
  it('liczone z najnowszej wagi, wzrostu i % tłuszczu do dnia tej wagi', () => {
    const d = derived(ms([['2026-01-01', { wzrost: 175 }], ['2026-12-01', { waga: 82, tkanka_tluszczowa: 20 }], ['2026-12-09', { waga: 80 }]]))
    expect(d.map((x) => [x.id, x.value])).toEqual([['bmi', 26.1], ['ffmi', 20.9], ['ffmi_norm', 21.2]])
    expect(d[0].from).toContain('09.12.2026')
  })
  it('bez wzrostu nic; bez % tłuszczu tylko BMI', () => {
    expect(derived(ms([['2026-12-09', { waga: 80 }]]))).toEqual([])
    expect(derived(ms([['2026-12-09', { waga: 80, wzrost: 180 }]])).map((x) => x.id)).toEqual(['bmi'])
  })
})

describe('podejrzane pomiary w „Wymaga uwagi” (F4.3)', () => {
  it('zakres i skok od poprzedniego; „tak było” zdejmuje tę wartość, poprawka wraca do kolejki', async () => {
    expect(suspects(ms([['2026-12-01', { waga: 77.3 }], ['2026-12-02', { waga: 7.7 }]])).map((x) => x.value)).toEqual([7.7])
    await data.saveMeasurement(null, { date: '2026-12-01', values: [{ metric: 'waga', value: 77.3, unit: 'kg' }], note: '' })
    const odd = await data.saveMeasurement(null, { date: '2026-12-09', values: [{ metric: 'waga', value: 67.3, unit: 'kg' }], note: '' })
    expect((await data.measurementInbox()).map((x) => [x.metric, x.value])).toEqual([['waga', 67.3]])
    await data.confirmMeasurement(odd.id, 'waga', 67.3)
    expect(await data.measurementInbox()).toEqual([])
    await data.saveMeasurement(odd.id, { date: '2026-12-09', values: [{ metric: 'waga', value: 57.3, unit: 'kg' }], note: '' })
    expect((await data.measurementInbox()).map((x) => x.value)).toEqual([57.3])
  })
})

describe('oś czasu ram fazy (F2.2)', () => {
  it('zostają tylko zapisy, które zmieniły kcal, makro albo tempo', () => {
    const r = (at: string, kcal: number, pace = -0.5) => ({ at, kcal, protein: 160, fat: 65, carbs: 240, paceTarget: pace })
    expect(nutritionTimeline([r('2026-11-03', 2300), r('2026-11-10', 2300), r('2026-11-24', 2200), r('2026-12-01', 2200, -0.4)]).map((x) => x.at))
      .toEqual(['2026-11-03', '2026-11-24', '2026-12-01'])
  })
  it('historia z tego urządzenia: stan początkowy i każda poprawka', async () => {
    const base: data.PhaseInput = {
      type: 'cut', status: 'ongoing', start: '2026-11-03', end: null, goal: '', kcal: 2300, protein: 160, fat: 65, carbs: 240,
      paceTarget: -0.5, steps: null, strengthPerWeek: 3, cardioPerWeek: null, cardioMin: null, cardioIntensity: null, otherActivity: '', planId: null, note: '',
    }
    const p = await data.savePhase(null, base)
    await data.savePhase(p.id, { ...base, kcal: 2200 })
    await data.savePhase(p.id, { ...base, kcal: 2200, goal: 'pas < 82' })
    const h = await data.phaseLocalHistory(p.id)
    expect(h.map((x) => x.phase.kcal)).toEqual([2300, 2200, 2200])
    expect(nutritionTimeline(h.map((x) => ({ at: x.at, kcal: x.phase.kcal ?? null, protein: 160, fat: 65, carbs: 240, paceTarget: -0.5 }))).length).toBe(2)
  })
})
