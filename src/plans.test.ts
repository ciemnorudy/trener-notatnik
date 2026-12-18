import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import Ajv2020Module from 'ajv/dist/2020'
import addFormatsModule from 'ajv-formats'
import { db, useDatabase } from './db'
import * as data from './data'
import { toContractExerciseDoc } from './contract'

let n = 0
beforeEach(() => { useDatabase(`pl${n++}`) })

const Ajv2020 = ((Ajv2020Module as unknown as { default?: unknown }).default ?? Ajv2020Module) as typeof Ajv2020Module
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as typeof addFormatsModule
const schema = (name: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../docs/contracts/${name}`, import.meta.url)), 'utf-8'))
const ajv = new Ajv2020({ allErrors: true, strict: false })
addFormats(ajv)

async function day(name: string, exercises: string[]) {
  const items = []
  for (const e of exercises) items.push({ exerciseId: (await data.ensureExercise(e)).id, sets: 3, reps: '6–10' })
  return { ...data.newDay(name), items }
}

describe('plany', () => {
  it('pierwszy plan jest aktywny, kolejny powstaje jako nieaktywny', async () => {
    const a = await data.savePlan('Masa', [await day('A', ['Przysiad'])], undefined, null)
    const b = await data.savePlan('Cięcie', [await day('A', ['Wiosłowanie'])], undefined, null)
    expect(a.status).toBe('active')
    expect(b.status).toBe('archived')
    expect((await data.currentPlan())!.name).toBe('Masa')
    expect((await data.latestPlans()).map((p) => p.name)).toEqual(['Masa', 'Cięcie'])
  })

  it('aktywacja przełącza plan; obie zmiany zostają jako nowe wersje', async () => {
    const a = await data.savePlan('Masa', [await day('A', ['Przysiad'])], undefined, null)
    const b = await data.savePlan('Cięcie', [await day('A', ['Wiosłowanie']), await day('B', ['Wyciskanie'])], undefined, null)
    await data.activatePlan(b.lineageId!)
    expect((await data.currentPlan())!.name).toBe('Cięcie')
    expect((await data.planHistory(a.lineageId)).map((p) => p.status)).toEqual(['archived', 'active'])
    expect((await data.planHistory(b.lineageId)).length).toBe(2)
    await data.deactivatePlan(b.lineageId!)
    expect(await data.currentPlan()).toBeUndefined()
  })

  it('edycja planu = nowa wersja tego planu, inny plan bez zmian', async () => {
    const a = await data.savePlan('Masa', [await day('A', ['Przysiad'])], undefined, null)
    const b = await data.savePlan('Cięcie', [await day('A', ['Wiosłowanie'])], undefined, null)
    const b2 = await data.savePlan('Cięcie', [...b.days, await day('C', ['Martwy ciąg'])], 'dodany C', b.lineageId)
    expect(b2.version).toBe(2)
    expect(b2.status).toBe('archived')
    expect((await data.planById(b.lineageId!))!.days.map((d) => d.name)).toEqual(['A', 'C'])
    expect((await data.planHistory(a.lineageId)).length).toBe(1)
    expect((await data.currentPlan())!.id).toBe(a.id)
  })

  it('duplikat kopiuje treningi (nowe id), a nie współdzieli ich', async () => {
    const a = await data.savePlan('Masa', [await day('A', ['Przysiad']), await day('B', ['Wyciskanie'])], undefined, null)
    const c = await data.duplicatePlan(a.lineageId!, 'Masa 2')
    expect(c.status).toBe('archived')
    expect(c.days.map((d) => d.name)).toEqual(['A', 'B'])
    expect(c.days[0].id).not.toBe(a.days[0].id)
    expect(c.days[0].items).toEqual(a.days[0].items)
    const c2 = await data.savePlan('Masa 2', [{ ...c.days[0], items: [] }], undefined, c.lineageId)
    expect((await data.planById(a.lineageId!))!.days[0].items.length).toBe(1)
    expect(c2.days[0].items.length).toBe(0)
  })

  it('sesja z planu bierze wariant z planu, a bez niego domyślny z biblioteki; historia ma pierwszeństwo', async () => {
    const sq = await data.saveExercise(null, { name: 'Przysiad', mode: 'weight', defaultVariant: 'Smith', note: null })
    const dl = await data.saveExercise(null, { name: 'Martwy ciąg', mode: 'weight', defaultVariant: null, note: null })
    const plan = await data.savePlan('P', [{ ...data.newDay('A'), items: [{ exerciseId: sq.id }, { exerciseId: dl.id, variant: 'Pas' }] }], undefined, null)
    const s1 = await data.startSession(plan, plan.days[0].id)
    const [e1, e2] = await data.sessionEntries(s1.id)
    expect([e1.variant, e2.variant]).toEqual(['Smith', 'Pas'])
    await data.updateEntry(e1.id, { sets: [{ reps: 5, kg: 100 }], variant: 'Wolny' })
    await data.finishSession(s1.id)
    const s2 = await data.startSession(plan, plan.days[0].id)
    expect((await data.sessionEntries(s2.id))[0].variant).toBe('Wolny')
  })
})

describe('biblioteka ćwiczeń', () => {
  it('zmiana nazwy: stara zostaje aliasem, wpisanie jej trafia w to samo ćwiczenie; rev rośnie', async () => {
    const ex = await data.ensureExercise('Podciąganie')
    const next = await data.saveExercise(ex.id, { name: 'Podciąganie nachwytem', mode: 'assist', defaultVariant: null, note: 'pełny zwis' })
    expect(next.id).toBe(ex.id)
    expect(next.aliases).toEqual(['Podciąganie'])
    expect(next.rev).toBe(2)
    expect((await data.ensureExercise('podciąganie')).id).toBe(ex.id)
    expect((await db.changes.toArray()).some((c) => c.entity === 'exercise')).toBe(true)
  })

  it('duplikat nazwy jest odrzucany, archiwizacja ukrywa przy wyborze', async () => {
    await data.ensureExercise('Przysiad')
    await expect(data.saveExercise(null, { name: ' przysiad ', mode: 'weight', defaultVariant: null, note: null })).rejects.toThrow(/już jest/)
    const ex = await data.ensureExercise('Wykroki')
    await data.setExerciseArchived(ex.id, true)
    expect(await data.exerciseNames()).toEqual(['Przysiad'])
    expect((await db.exercises.get(ex.id))!.rev).toBe(2)
  })

  it('dokument ćwiczenia przechodzi schemat trener.exercise/1', async () => {
    const valid = ajv.compile(schema('exercise.schema.json'))
    const ex = await data.saveExercise(null, { name: 'Pompki', mode: 'bodyweight', defaultVariant: 'Na poręczach', note: null })
    const doc = toContractExerciseDoc(ex, { userId: 'u1', deviceId: 'd1' })
    expect(valid(doc) ? [] : valid.errors).toEqual([])
    expect(valid(schema('example-exercise.json')) ? [] : valid.errors).toEqual([])
  })

  it('plan z obciążeniem, wariantem i notatką oraz plan nieaktywny przechodzą schemat programu', async () => {
    const valid = ajv.compile(schema('program.schema.json'))
    const sq = await data.ensureExercise('Przysiad')
    await data.savePlan('Masa', [{ ...data.newDay('A'), items: [{ exerciseId: sq.id, sets: 3, reps: '6–8', load: '100', variant: 'Smith', note: 'pauza' }] }], undefined, null)
    await data.savePlan('Cięcie', [{ ...data.newDay('A'), items: [{ exerciseId: sq.id, load: 'fiolet' }] }], undefined, null)
    const { programs } = await data.exportContract()
    for (const p of programs) expect(valid(p) ? [] : valid.errors).toEqual([])
    const masa = programs.find((p) => p.name === 'Masa')!
    expect(masa.days[0].exercises[0]).toMatchObject({ default_variant: 'Smith', note: 'pauza', prescription: { load: '100', sets: 3, reps_min: 6, reps_max: 8 } })
    expect(programs.find((p) => p.name === 'Cięcie')!.status).toBe('archived')
  })
})
