import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import Ajv2020Module from 'ajv/dist/2020'
import addFormatsModule from 'ajv-formats'
import type { ContractExerciseDoc, ContractMeasurementDoc, ContractPhaseDoc, ContractProgram, ContractSession } from '../src/contract'
import { Conflict, DEVICE, type Store } from './store'
import * as t from './tools'

/** Agent MCP (A1–A6) na danych syntetycznych: odczyt, liczby z kodu, zapis tylko po kodzie potwierdzenia. */

const Ajv2020 = ((Ajv2020Module as unknown as { default?: unknown }).default ?? Ajv2020Module) as typeof Ajv2020Module
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as typeof addFormatsModule
const ajv = new Ajv2020({ allErrors: true, strict: false })
addFormats(ajv)
const schema = (n: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../docs/contracts/${n}`, import.meta.url)), 'utf-8'))
const validMeasurement = ajv.compile(schema('measurement.schema.json'))
const validPhase = ajv.compile(schema('phase.schema.json'))

const U = '00000000-0000-4000-8000-000000000001'
const NOW = Date.parse('2026-12-26T10:00:00Z')

function session(id: string, at: string, day: string, sets: [number, number][]): ContractSession {
  return {
    schema: 'trener.session/3', id, user_id: U, rev: 1, updated_at: at, device_id: 'tel', status: 'active', source: 'app',
    started_at: at, ended_at: at, date_precision: 'exact', plan: { program_id: 'p1', program_name: 'FBW', day }, note: null, import_ref: null,
    exercises: [{
      order: 0, exercise_id: 'dl', name: 'Martwy ciąg', variant: null, setup: null, status: 'done', swapped_from: null, mode: 'sets', text: null, note: null,
      sets: sets.map(([reps, kg], i) => ({ order: i, reps, kg })),
    }],
  }
}

function memStore() {
  const phase: ContractPhaseDoc = {
    schema: 'trener.phase/1', id: '00000000-0000-4000-8000-0000000000f1', user_id: U, rev: 1, updated_at: '2026-11-01T08:00:00Z', device_id: 'tel',
    type: 'cut', status: 'ongoing', start: '2026-11-01', end: null, goal: 'pas 84 cm',
    nutrition: { kcal: 2300, protein_g: 180, fat_g: 70, carbs_g: 230 }, pace_target_kg_week: -0.5,
    activity: { steps_per_day: 9000, strength_per_week: 3, cardio_per_week: null, cardio_min: null, cardio_intensity: null, other: null },
    program_id: null, note: null,
  }
  const m = (id: string, date: string, waga: number): ContractMeasurementDoc => ({
    schema: 'trener.measurement/1', id, user_id: U, rev: 1, updated_at: `${date}T07:00:00Z`, device_id: 'tel', date,
    values: [{ metric: 'waga', value: waga, unit: 'kg' }, { metric: 'wzrost', value: 180, unit: 'cm' }], note: null, status: 'active',
  })
  const db = {
    sessions: [session('s1', '2026-12-18T17:00:00Z', 'A', [[5, 110], [4, 110]]), session('s2', '2026-12-11T17:00:00Z', 'A', [[5, 107]])],
    measurements: [m('00000000-0000-4000-8000-0000000000a1', '2026-11-01', 90), m('00000000-0000-4000-8000-0000000000a2', '2026-12-20', 86.5)],
    phaseRevs: [{ doc: phase, received_at: phase.updated_at }],
    exercises: [{ schema: 'trener.exercise/3', id: 'dl', user_id: U, rev: 1, updated_at: '2026-11-01T00:00:00Z', device_id: 'tel', name: 'Martwy ciąg', aliases: ['deadlift'], mode: 'weight', counterweight: false, levels: [], default_variant: null, note: null, status: 'active' }] as ContractExerciseDoc[],
    programs: [] as ContractProgram[],
  }
  const latest = <T extends { id: string; rev: number }>(xs: T[]) => [...new Map(xs.sort((a, b) => a.rev - b.rev).map((x) => [x.id, x])).values()]
  const store: Store = {
    who: async () => ({ userId: U, email: 'test@example.test' }),
    sessions: async () => db.sessions,
    programs: async () => db.programs,
    exercises: async () => db.exercises,
    measurements: async () => latest(db.measurements),
    phases: async () => latest(db.phaseRevs.map((r) => r.doc)),
    phaseRevisions: async (id) => db.phaseRevs.filter((r) => r.doc.id === id),
    insertMeasurement: async (d) => {
      if (db.measurements.some((x) => x.id === d.id && x.rev === d.rev)) throw new Conflict('dup')
      db.measurements.push(d)
    },
    insertPhase: async (d) => {
      if (db.phaseRevs.some((x) => x.doc.id === d.id && x.doc.rev === d.rev)) throw new Conflict('dup')
      db.phaseRevs.push({ doc: d, received_at: d.updated_at })
    },
  }
  return { store, db }
}

describe('agent MCP: odczyt (A1, A6)', () => {
  it('stan: faza z wynikiem liczonym z pomiarów, BMI, ostatnie sesje', async () => {
    const { store } = memStore()
    const s = await t.stan(store, '2026-12-26')
    expect(s).toContain('Redukcja')
    expect(s).toContain('Wynik waga: 90 → 86,5 kg (−3,5 kg')
    expect(s).toContain('BMI 26,7')
    expect(s).toContain('Martwy ciąg: 5×110, 4×110')
  })
  it('historia ćwiczenia po aliasie, z szac. 1RM z kodu', async () => {
    const { store } = memStore()
    const h = await t.historiaCwiczenia(store, 'Deadlift')
    expect(h).toContain('Martwy ciąg: 2 sesji')
    expect(h).toContain('szac. 1RM 128,3 kg')
    expect(await t.historiaCwiczenia(store, 'wiosłowanie')).toContain('Nie znalazłem')
  })
})

describe('agent MCP: zapis tylko po potwierdzeniu (A4, A5)', () => {
  it('pomiar: podgląd nic nie zapisuje; zatwierdzenie zapisuje dokument zgodny z kontraktem; kod działa raz', async () => {
    const { store, db } = memStore()
    const p = await t.zaproponujPomiar(store, { data: '2026-12-26', wartosci: [{ miara: 'waga', wartosc: 86.1 }, { miara: 'pas', wartosc: 88 }] }, NOW)
    expect(db.measurements.length).toBe(2)
    const kod = p.match(/kodem ([A-Z0-9]{6})/)![1]
    expect(await t.zatwierdz(store, kod, NOW)).toContain('Zapisane')
    const saved = db.measurements.at(-1)!
    expect(validMeasurement(saved) ? [] : validMeasurement.errors).toEqual([])
    expect([saved.device_id, saved.rev, saved.values.map((v) => v.unit)]).toEqual([DEVICE, 1, ['kg', 'cm']])
    expect(await t.zatwierdz(store, kod, NOW)).toContain('Nie ma takiego kodu')
  })
  it('pomiar: nieznana miara i literówka; ten sam dzień = poprawka jako nowa rewizja', async () => {
    const { store } = memStore()
    expect(await t.zaproponujPomiar(store, { data: '2026-12-26', wartosci: [{ miara: 'biceps', wartosc: 40 }] }, NOW)).toContain('Nieznane miary')
    expect(await t.zaproponujPomiar(store, { data: '2026-12-26', wartosci: [{ miara: 'waga', wartosc: 68 }] }, NOW)).toContain('Uwaga: 68 kg? Poprzednio 86,5 kg.')
    const fix = await t.zaproponujPomiar(store, { data: '2026-12-20', wartosci: [{ miara: 'waga', wartosc: 86.4 }] }, NOW)
    expect(fix).toContain('Poprawka pomiaru z 20.12.2026 (rewizja 2')
  })
  it('kod wygasa po 15 minutach', async () => {
    const { store, db } = memStore()
    const p = await t.zaproponujPomiar(store, { data: '2026-12-26', wartosci: [{ miara: 'waga', wartosc: 86 }] }, NOW)
    const kod = p.match(/kodem ([A-Z0-9]{6})/)![1]
    expect(await t.zatwierdz(store, kod, NOW + 16 * 60_000)).toContain('wygasł')
    expect(db.measurements.length).toBe(2)
  })
  it('zmiana fazy: wymaga powodu, pokazuje różnicę, powód z datą w notatce, historia rewizji z autorem', async () => {
    const { store, db } = memStore()
    expect(await t.zaproponujZmianeFazy(store, { kcal: 2200, powod: ' ' }, NOW)).toContain('Podaj powód')
    expect(await t.zaproponujZmianeFazy(store, { kcal: 2300, powod: 'x' }, NOW)).toContain('nic do zmiany')
    const p = await t.zaproponujZmianeFazy(store, { kcal: 2200, wegle_g: 205, powod: 'waga stoi od 2 tygodni' }, NOW)
    expect(p).toContain('- kcal: 2300 → 2200')
    expect(p).toContain('- węglowodany g: 230 → 205')
    await t.zatwierdz(store, p.match(/kodem ([A-Z0-9]{6})/)![1], NOW)
    const d = db.phaseRevs.at(-1)!.doc
    expect(validPhase(d) ? [] : validPhase.errors).toEqual([])
    expect([d.rev, d.note, d.device_id]).toEqual([2, '[26.12.2026] waga stoi od 2 tygodni', DEVICE])
    const hist = await t.fazy(store, d.id, '2026-12-26')
    expect(hist).toContain('rewizja 1, 2026-11-01 (aplikacja): 2300 kcal')
    expect(hist).toContain('rewizja 2, 2026-12-26 (agent): 2200 kcal')
  })
  it('konflikt: ktoś zapisał tę rewizję wcześniej → błąd, nic nie nadpisane', async () => {
    const { store, db } = memStore()
    const p = await t.zaproponujZmianeFazy(store, { kcal: 2200, powod: 'test' }, NOW)
    db.phaseRevs.push({ doc: { ...db.phaseRevs[0].doc, rev: 2 }, received_at: '' })
    await expect(t.zatwierdz(store, p.match(/kodem ([A-Z0-9]{6})/)![1], NOW)).rejects.toThrow(Conflict)
  })
})
