import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import Ajv2020Module from 'ajv/dist/2020'
import addFormatsModule from 'ajv-formats'
import { db, useDatabase } from './db'
import * as data from './data'
import { fromContractDays, type ContractProgram } from './contract'
import { heaviest, loadKg, lowerBound, prescriptionLine } from './logic'

const Ajv2020 = ((Ajv2020Module as unknown as { default?: unknown }).default ?? Ajv2020Module) as typeof Ajv2020Module
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as typeof addFormatsModule
const read = (name: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../docs/contracts/${name}`, import.meta.url)), 'utf-8'))
const ajv = new Ajv2020({ allErrors: true, strict: false })
addFormats(ajv)
const v4 = ajv.compile(read('program.schema.json'))
const v3 = ajv.compile(read('program-3.schema.json'))
const v2 = ajv.compile(read('program-2.schema.json'))
const v1 = ajv.compile(read('program-1.schema.json'))

let n = 0
beforeEach(() => { useDatabase(`p2-${n++}`) })

async function recipePlan(description?: string) {
  const pull = await data.ensureExercise('Lat pull down')
  const alt = await data.ensureExercise('Podciąganie na maszynie')
  const dl = await data.ensureExercise('Martwy ciąg')
  return data.savePlan('Redukcja', [{
    ...data.newDay('A'),
    items: [
      { exerciseId: pull.id, sets: 2, reps: '8–12', rir: '1–2', stepText: 'ciemniejsza guma', alternatives: [{ exerciseId: alt.id, note: 'własny ciężar' }] },
      { exerciseId: dl.id, sets: 3, reps: '5–8', load: '85', rir: '2', stepKg: 5 },
    ],
  }], undefined, null, description)
}

describe('recepta 2.0: obliczenia w edytorze planu (Q4)', () => {
  it('dół przedziału wzorem z arkusza, tylko dla góry 3–12', () => {
    expect(lowerBound(8, 85, 5)).toBe(5)              // ⌊38 × 85 / 90 − 30⌋ = ⌊5,89⌋
    expect(lowerBound(12, 60, 2.5)).toBe(10)          // ⌊42 × 60 / 62,5 − 30⌋ = ⌊10,32⌋
    expect(lowerBound(12, 20, 2)).toBe(8)             // ⌊42 × 20 / 22 − 30⌋ = ⌊8,18⌋
    expect(lowerBound(13, 60, 2.5)).toBeNull()
    expect(lowerBound(2, 60, 2.5)).toBeNull()
    expect(lowerBound(10, 60, null)).toBeNull()
    expect(lowerBound(10, null, 2.5)).toBeNull()
  })

  it('ciężar z pola planu (liczba) albo z ostatniej sesji; guma to nie liczba', () => {
    expect(loadKg('85')).toBe(85)
    expect(loadKg('62,5 kg')).toBe(62.5)
    expect(loadKg('fiolet')).toBeNull()
    expect(heaviest([{ reps: 8, kg: 60 }, { reps: 6, kg: 65 }, { reps: 5, kg: 650, flag: 'suspect' }])).toBe(65)
    expect(heaviest([{ reps: 10, kg: null }])).toBeNull()
  })

  it('linia recepty na sali pokazuje tylko to, co zapisano; alternatywa bez obciążenia z planu', () => {
    expect(prescriptionLine({ sets: 3, reps: '5–8', load: '85', rir: '2', stepKg: 2.5 })).toBe('3 × 5–8 · RIR 2 · 85 · skok 2,5 kg')
    expect(prescriptionLine({ sets: 3, reps: '5–8', load: '85' }, false)).toBe('3 × 5–8')
    expect(prescriptionLine({ reps: '8–12', stepText: 'lżejsza guma' })).toBe('8–12 · skok: lżejsza guma')
    expect(prescriptionLine({})).toBe('')
  })
})

describe('kontrakt trener.program/4 (z odczytem /1–/3)', () => {
  it('eksport przechodzi schemat v4: RIR, skok, alternatywy, opis; przykłady v1–v4 też', async () => {
    await recipePlan('Dokładam, gdy wszystkie serie dojdą do góry.')
    const [doc] = (await data.exportContract()).programs
    expect(v4(doc) ? [] : v4.errors).toEqual([])
    expect(doc.schema).toBe('trener.program/4')
    expect(doc.description).toBe('Dokładam, gdy wszystkie serie dojdą do góry.')
    const [pull, dl] = doc.days[0].exercises
    expect(pull.prescription).toMatchObject({ rir: '1–2', step_kg: null, step_text: 'ciemniejsza guma' })
    expect(pull.alternatives).toEqual([{ exercise_id: expect.any(String), name: 'Podciąganie na maszynie', default_variant: null, note: 'własny ciężar', prescription: null, exercise_mode: 'weight', counterweight: false }])
    expect(dl.prescription).toMatchObject({ rir: '2', step_kg: 5, step_text: null, load: '85' })
    expect(v4(read('example-program.json')) ? [] : v4.errors).toEqual([])
    expect(v3(read('example-program-3.json')) ? [] : v3.errors).toEqual([])
    expect(v4({ ...read('example-program-3.json'), schema: 'trener.program/4' }) ? [] : v4.errors).toEqual([])   // /4 jest nadzbiorem /3
    expect(v2(read('example-program-2.json')) ? [] : v2.errors).toEqual([])
    expect(v3({ ...read('example-program-2.json'), schema: 'trener.program/3' }) ? [] : v3.errors).toEqual([])   // /3 jest nadzbiorem /2
    const old = { ...read('example-program-2.json'), schema: 'trener.program/1', description: undefined }
    for (const d of old.days) for (const x of d.exercises) {
      delete x.alternatives
      if (x.prescription) { delete x.prescription.rir; delete x.prescription.step_kg; delete x.prescription.step_text }
    }
    delete old.description
    expect(v1(old) ? [] : v1.errors).toEqual([])
  })

  it('odczyt: v2 wraca bez strat, v1 daje puste nowe pola', async () => {
    const plan = await recipePlan()
    const [doc] = (await data.exportContract()).programs
    const days = fromContractDays(doc, (l) => plan.days.find((d) => d.name === l)!.id)
    expect(days[0].items.map((i) => [i.rir, i.stepKg, i.stepText, i.alternatives?.length])).toEqual([['1–2', null, 'ciemniejsza guma', 1], ['2', 5, null, 0]])
    const v1doc = { ...doc, schema: 'trener.program/1' } as ContractProgram
    for (const x of v1doc.days[0].exercises) { delete x.alternatives; if (x.prescription) { delete x.prescription.rir; delete x.prescription.step_kg; delete x.prescription.step_text } }
    const back = fromContractDays(v1doc, () => 'd')
    expect(back[0].items.map((i) => [i.rir, i.stepKg, i.stepText, i.alternatives])).toEqual([[null, null, null, []], [null, null, null, []]])
  })
})

describe('szczeble progresji w kontrakcie (buglog #6, pole ladder istnieje w program/2)', () => {
  it('szczeble planu idą do prescription.ladder, przechodzą schemat i wracają bez strat', async () => {
    const pull = await data.ensureExercise('Lat pull down')
    const plan = await data.savePlan('FBW', [{ ...data.newDay('A'), items: [
      { exerciseId: pull.id, sets: 3, reps: '6–12', stepKg: 2.5, ladder: ['3x6', '3x8', '3x10', '3x11', '3x12'] },
      { exerciseId: pull.id, ladder: ['3x8'] },
    ] }])
    const [doc] = (await data.exportContract()).programs
    expect(v4(doc) ? [] : v4.errors).toEqual([])
    expect(doc.days[0].exercises[0].prescription!.ladder).toEqual(['3x6', '3x8', '3x10', '3x11', '3x12'])
    expect(doc.days[0].exercises[1].prescription).not.toBeNull()          // same szczeble to już recepta
    const days = fromContractDays(doc, (l) => plan.days.find((d) => d.name === l)!.id)
    expect(days[0].items[0].ladder).toEqual(['3x6', '3x8', '3x10', '3x11', '3x12'])
  })
})

describe('opis planu (Q5)', () => {
  it('przechodzi na kolejne wersje (aktywacja, zmiana) i do kopii; zmiana opisu = nowa wersja', async () => {
    const a = await recipePlan('Zasady A')
    const b = await data.savePlan('Masa', [data.newDay('A')], undefined, null)
    await data.activatePlan(b.lineageId!)
    expect((await data.planById(a.lineageId!))!.description).toBe('Zasady A')
    const v = await data.savePlan('Redukcja', a.days, 'opis', a.lineageId, 'Zasady B')
    expect([v.version, v.description]).toEqual([3, 'Zasady B'])
    const same = await data.savePlan('Redukcja', a.days, undefined, a.lineageId)
    expect(same.description).toBe('Zasady B')
    const copy = await data.duplicatePlan(a.lineageId!, 'Kopia')
    expect(copy.description).toBe('Zasady B')
  })
})

describe('zamiana na alternatywę i z powrotem', () => {
  it('powrót do ćwiczenia z planu nie zostawia „zamiast: to samo”', async () => {
    const plan = await recipePlan()
    const s = await data.startSession(plan, plan.days[0].id)
    const [first] = await data.sessionEntries(s.id)
    const alt = await data.swapExercise(first.id, 'Podciąganie na maszynie')
    expect(alt.swappedFrom).toBe('Lat pull down')
    const back = await data.swapExercise(first.id, 'Lat pull down')
    expect(back.swappedFrom).toBeNull()
    expect((await db.entries.get(first.id))!.nameSnapshot).toBe('Lat pull down')
  })
})
