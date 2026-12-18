import { describe, expect, it } from 'vitest'
import { fmtSets, parseQuick } from './logic'

const ok = (raw: string, mode: 'weight' | 'bodyweight' | 'assist' = 'weight') => {
  const q = parseQuick(raw, mode)
  expect(q.error).toBeUndefined()
  return fmtSets(q.sets!)
}

describe('szybki wpis (parytet z komórką arkusza)', () => {
  it('lista serii powt × kg w różnych zapisach', () => {
    expect(ok('10×50, 8×60')).toBe('10×50, 8×60')
    expect(ok('10x50 8x60 8 x 60')).toBe('10×50, 8×60, 8×60')
    expect(ok('10;50/7;60/8;60')).toBe('10×50, 7×60, 8×60')     // zapis z arkusza
    expect(ok('6;30/6;30/6:30')).toBe('6/6/6 × 30')              // „:” jak literówka w arkuszu
    expect(ok('8×7,5, 8×7,5')).toBe('8/8 × 7,5')                  // przecinek dziesiętny
  })
  it('wspólny ciężar i serie × powtórzenia × kg', () => {
    expect(ok('5/5/5 × 60')).toBe('5/5/5 × 60')
    expect(ok('3×5×100')).toBe('5/5/5 × 100')
  })
  it('same powtórzenia i guma', () => {
    expect(ok('15/12/10', 'bodyweight')).toBe('15/12/10 powt.')
    expect(ok('8/8/6 czerwona', 'assist')).toBe('8/8/6 · czerwona')
    expect(ok('5 5 5', 'assist')).toBe('5/5/5 powt.')
  })
  it('nie zgaduje: niejasny zapis to błąd, nie zapis', () => {
    expect(parseQuick('10x50,7x60', 'weight').error).toMatch(/Nie rozumiem/)
    expect(parseQuick('pięć', 'weight').error).toBeTruthy()
    expect(parseQuick('8x27', 'assist').error).toMatch(/opis wspomagania/)
    expect(parseQuick('', 'weight').error).toBeTruthy()
    expect(parseQuick('30x5x100', 'weight').error).toMatch(/więcej niż/)
  })
})

import { e1rm, entryValue, measureFor, progressPoints } from './logic'
import type { Entry, Session } from './db'

describe('progres siły', () => {
  it('Epley jak w arkuszu: 5 × 80 kg ≈ 93,3; najlepsza seria sesji', () => {
    expect(Math.round(e1rm(5, 80) * 10) / 10).toBe(93.3)
    expect(entryValue([{ reps: 10, kg: 50 }, { reps: 7, kg: 60 }, { reps: 8, kg: 60 }], 'e1rm')).toBe(76)
    expect(entryValue([{ reps: 4, kg: 80 }, { reps: 4, kg: 80 }], 'e1rm')).toBe(90.7)    // „90,7” z arkusza
  })
  it('miara według ustawień ćwiczenia', () => {
    expect(measureFor('weight')).toBe('e1rm')
    expect(measureFor('weight', true)).toBe('assistKg')
    expect(measureFor('bodyweight')).toBe('reps')
    expect(measureFor('assist')).toBe('reps')
    expect(entryValue([{ reps: 20, kg: null }, { reps: 15, kg: null }, { reps: 13, kg: null }], 'reps')).toBe(48)
    expect(entryValue([{ reps: 6, kg: 27 }, { reps: 7, kg: 25 }], 'assistKg')).toBe(25)
    expect(entryValue([{ reps: null, kg: 60 }], 'e1rm')).toBeNull()
  })
  it('punkty od najstarszej sesji, z wariantem; zapis tekstem pomijany', () => {
    const s = (k: number) => ({ id: `s${k}`, sortKey: k }) as Session
    const e = (k: number, kg: number, variant: string | null = null, mode?: 'text') =>
      ({ id: `e${k}`, sets: [{ reps: 5, kg }], variant, mode }) as unknown as Entry
    const pts = progressPoints([
      { entry: e(3, 70, 'Smith'), session: s(3) }, { entry: e(1, 60), session: s(1) }, { entry: e(2, 65, null, 'text'), session: s(2) },
    ], 'e1rm')
    expect(pts.map((p) => [p.x, p.variant])).toEqual([[0, 'podstawowy'], [2, 'Smith']])
  })
})

import { pickMeasure } from './logic'
describe('miara z danych', () => {
  it('ćwiczenie w trybie ciężaru bez kilogramów liczy sumę powtórzeń', () => {
    const r = (kg: number | null) => ({ entry: { sets: [{ reps: 15, kg }] } as unknown as Entry })
    expect(pickMeasure([r(null), r(null), r(42)], 'weight')).toBe('reps')
    expect(pickMeasure([r(60), r(null), r(62)], 'weight')).toBe('e1rm')
    expect(pickMeasure([r(60)], 'weight', true)).toBe('assistKg')
  })
})

import { seriesOf } from './chart'
describe('warianty na wykresie', () => {
  it('pokazuje 4 ostatnio używane, starsze opisuje', () => {
    const pts = ['a', 'b', 'c', 'd', 'e', 'f', 'e'].map((variant, x) => ({ x, value: 1, variant }) as never)
    expect(seriesOf(pts)).toEqual({ shown: ['c', 'd', 'e', 'f'], hidden: ['b', 'a'] })
  })
})
