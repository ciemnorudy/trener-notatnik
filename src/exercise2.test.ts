import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import Ajv2020Module from 'ajv/dist/2020'
import addFormatsModule from 'ajv-formats'
import { db, useDatabase } from './db'
import * as data from './data'
import { fromContractExerciseDoc, toContractExerciseDoc, type ContractExerciseDoc } from './contract'

const Ajv2020 = ((Ajv2020Module as unknown as { default?: unknown }).default ?? Ajv2020Module) as typeof Ajv2020Module
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as typeof addFormatsModule
const schema = (name: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../docs/contracts/${name}`, import.meta.url)), 'utf-8'))
const ajv = new Ajv2020({ allErrors: true, strict: false })
addFormats(ajv)
const valid2 = ajv.compile(schema('exercise.schema.json'))
const valid1 = ajv.compile(schema('exercise-1.schema.json'))
const who = { userId: '00000000-0000-4000-8000-000000000001', deviceId: 'test-1' }

let n = 0
beforeEach(() => { useDatabase(`x${n++}`) })

describe('trener.exercise/2: przełącznik odciążenia (E7)', () => {
  it('eksport przechodzi schemat /2, przykład z repo też', async () => {
    const ex = await data.saveExercise(null, { name: 'Podciąganie na maszynie', mode: 'weight', counterweight: true, defaultVariant: null, note: null })
    const doc = toContractExerciseDoc(ex, who)
    expect(doc).toMatchObject({ schema: 'trener.exercise/3', counterweight: true })
    expect(valid2(doc) ? [] : valid2.errors).toEqual([])
    expect(valid2(schema('example-exercise.json')) ? [] : valid2.errors).toEqual([])
  })

  it('odciążenie ma sens tylko przy ciężarze: inny tryb zapisuje false', async () => {
    const ex = await data.saveExercise(null, { name: 'Rolka', mode: 'bodyweight', counterweight: true, defaultVariant: null, note: null })
    expect(ex.counterweight).toBe(false)
    expect(toContractExerciseDoc({ ...ex, counterweight: true }, who).counterweight).toBe(false)
  })

  it('zmiana przełącznika = nowa rewizja i wpis w historii zmian', async () => {
    const ex = await data.saveExercise(null, { name: 'Dipy', mode: 'weight', defaultVariant: null, note: null })
    const next = await data.saveExercise(ex.id, { name: 'Dipy', mode: 'weight', counterweight: true, defaultVariant: null, note: null })
    expect(next.rev).toBe(2)
    const ch = await db.changes.where('entityId').equals(ex.id).toArray()
    expect(ch.at(-1)).toMatchObject({ before: { counterweight: false }, after: { counterweight: true } })
  })

  it('dokument /1 z serwera czyta się jako counterweight = false', () => {
    const v1: ContractExerciseDoc = { ...schema('example-exercise.json'), schema: 'trener.exercise/1' }
    delete v1.counterweight
    delete v1.levels
    expect(valid1(v1) ? [] : valid1.errors).toEqual([])
    expect(fromContractExerciseDoc(v1, undefined).counterweight).toBe(false)
  })
})

describe('historia jednego ćwiczenia', () => {
  it('od najnowszej sesji, bez pustych i usuniętych wpisów', async () => {
    const day = { ...data.newDay('A'), items: [] }
    await data.savePlan('P', [day])
    const plan = await data.currentPlan()
    const ex = await data.ensureExercise('Martwy ciąg')
    const s1 = await data.startSession(plan, plan!.days[0].id)
    const e1 = await data.addExerciseToSession(s1.id, 'Martwy ciąg')
    await data.updateEntry(e1.id, { sets: [{ reps: 5, kg: 60 }] })
    const s2 = await data.startSession(plan, plan!.days[0].id)
    await db.sessions.update(s2.id, { sortKey: s1.sortKey + 1 })
    const e2 = await data.addExerciseToSession(s2.id, 'Martwy ciąg')
    await db.entries.update(e2.id, { sortKey: s1.sortKey + 1 })
    await data.updateEntry(e2.id, { sets: [{ reps: 4, kg: 80 }] })
    const s3 = await data.startSession(plan, plan!.days[0].id)
    await data.addExerciseToSession(s3.id, 'Martwy ciąg')                       // pusty: pomijamy
    const h = await data.exerciseHistory(ex.id)
    expect(h.map((r) => r.entry.sets[0].kg)).toEqual([80, 60])
  })
})
