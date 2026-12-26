import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import Ajv2020Module from 'ajv/dist/2020'
import addFormatsModule from 'ajv-formats'
import { db, useDatabase, type Entry, type Session, type SetRow } from './db'
import * as data from './data'
import { fromContractExerciseDoc, toContractExerciseDoc, type ContractExerciseDoc } from './contract'
import { entryValue, levelKey, levelOf, measureFor, pickMeasure, progressPoints } from './logic'

/** Iteracja 12: kolejność gum (F5.2, kontrakt trener.exercise/3, E8–E11). */

const Ajv2020 = ((Ajv2020Module as unknown as { default?: unknown }).default ?? Ajv2020Module) as typeof Ajv2020Module
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as typeof addFormatsModule
const schema = (name: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../docs/contracts/${name}`, import.meta.url)), 'utf-8'))
const ajv = new Ajv2020({ allErrors: true, strict: false })
addFormats(ajv)
const valid3 = ajv.compile(schema('exercise.schema.json'))
const valid2 = ajv.compile(schema('exercise-2.schema.json'))
const who = { userId: '00000000-0000-4000-8000-000000000001', deviceId: 'test-1' }
const LEVELS = ['czarna', 'fioletowa', 'czerwona', 'żółta']

let n = 0
beforeEach(() => { useDatabase(`bands${n++}`) })

const band = (reps: number, assist: string | null): SetRow => ({ reps, kg: null, assist })
let k = 0
const row = (sets: SetRow[]): { entry: Entry; session: Session } => {
  k++
  return {
    entry: { id: `e${k}`, sessionId: `s${k}`, exerciseId: 'podciaganie', order: 0, sortKey: k, variant: null, events: [], note: '', sets, updatedAt: '' } as unknown as Entry,
    session: { id: `s${k}`, sortKey: k, dayName: 'A' } as unknown as Session,
  }
}

describe('dopasowanie serii do gumy (E9)', () => {
  it('małe litery, bez słowa „guma” w każdej odmianie, pojedyncze spacje; spoza listy = null', () => {
    expect(levelKey('  Czerwona   GUMA ')).toBe('czerwona')
    expect(levelKey('gumą żółtą')).toBe('żółtą')
    expect(levelOf('czerwona guma', LEVELS)).toBe(3)
    expect(levelOf('Guma czarna', LEVELS)).toBe(1)
    expect(levelOf('żółta', LEVELS)).toBe(4)
    expect(levelOf('zielona', LEVELS)).toBeNull()
    expect(levelOf('guma', LEVELS)).toBeNull()
    expect(levelOf('czerwona', [])).toBeNull()
    expect(levelOf(null, LEVELS)).toBeNull()
  })
})

describe('miara „guma” (E10)', () => {
  it('najtrudniejsza guma w sesji; serie spoza listy nie liczą się, ale nie psują sesji', () => {
    expect(entryValue([band(8, 'czarna'), band(6, 'fioletowa guma'), band(5, 'zielona')], 'level', LEVELS)).toBe(2)
    expect(entryValue([band(8, 'zielona')], 'level', LEVELS)).toBeNull()
    // seria bez opisu gumy (import arkusza): liczy się wariant wpisu
    expect(entryValue([{ reps: 6, kg: null }], 'level', LEVELS, 'Czerwona guma')).toBe(3)
    expect(entryValue([band(6, 'czarna')], 'level', LEVELS, 'Czerwona guma')).toBe(1)
    expect(measureFor('assist', false, LEVELS)).toBe('level')
    expect(measureFor('assist', false, [])).toBe('reps')
    expect(measureFor('weight', false, LEVELS)).toBe('e1rm')
  })

  it('bez żadnej pasującej serii wykres zostaje przy sumie powtórzeń; punkty idą po szczeblach', () => {
    const rows = [row([band(8, 'czarna'), band(8, 'czarna')]), row([band(6, 'fioletowa')]), row([band(5, 'czerwona'), band(8, 'fioletowa')])]
    expect(pickMeasure([row([band(8, 'zielona')])], 'assist', false, LEVELS)).toBe('reps')
    expect(pickMeasure(rows, 'assist', false, LEVELS)).toBe('level')
    expect(progressPoints(rows, 'level', LEVELS).map((p) => p.value)).toEqual([1, 2, 3])
  })
})

describe('kontrakt trener.exercise/3 (E8, E11)', () => {
  it('kolejność gum zapisuje się w ćwiczeniu: bez pustych i powtórzeń, ślad w historii zmian, dokument /3 zgodny ze schematem', async () => {
    const ex = await data.saveExercise(null, { name: 'Podciąganie', mode: 'assist', defaultVariant: null, note: null })
    const next = await data.saveExercise(ex.id, {
      name: 'Podciąganie', mode: 'assist', defaultVariant: null, note: null,
      levels: [' czarna ', '', 'Fioletowa', 'fioletowa guma', 'czerwona'],
    })
    expect(next.levels).toEqual(['czarna', 'Fioletowa', 'czerwona'])
    expect(next.rev).toBe(2)
    const ch = await db.changes.where('entityId').equals(ex.id).toArray()
    expect(ch.at(-1)).toMatchObject({ before: { levels: [] }, after: { levels: ['czarna', 'Fioletowa', 'czerwona'] } })
    const doc = toContractExerciseDoc(next, who)
    expect(valid3(doc) ? [] : valid3.errors).toEqual([])
    expect(doc).toMatchObject({ schema: 'trener.exercise/3', levels: ['czarna', 'Fioletowa', 'czerwona'] })
    expect(valid3(schema('example-exercise.json')) ? [] : valid3.errors).toEqual([])
  })

  it('lista gum tylko przy trybie „z gumą”: zmiana trybu ją czyści', async () => {
    const ex = await data.saveExercise(null, { name: 'Wiosłowanie', mode: 'assist', levels: ['lekka', 'mocna'], defaultVariant: null, note: null })
    expect(ex.levels).toEqual(['lekka', 'mocna'])
    const w = await data.saveExercise(ex.id, { name: 'Wiosłowanie', mode: 'weight', levels: ['lekka'], defaultVariant: null, note: null })
    expect(w.levels).toEqual([])
    expect(toContractExerciseDoc(w, who).levels).toEqual([])
  })

  it('dokument /2 z serwera czyta się jako levels = []', () => {
    const v2: ContractExerciseDoc = { ...schema('example-exercise.json'), schema: 'trener.exercise/2' }
    delete v2.levels
    expect(valid2(v2) ? [] : valid2.errors).toEqual([])
    expect(fromContractExerciseDoc(v2, undefined).levels).toEqual([])
    expect(fromContractExerciseDoc(schema('example-exercise.json'), undefined).levels).toEqual(LEVELS)
  })
})
