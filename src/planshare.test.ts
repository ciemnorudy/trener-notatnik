import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import Ajv2020Module from 'ajv/dist/2020'
import addFormatsModule from 'ajv-formats'
import { db, useDatabase } from './db'
import * as data from './data'

/** Iteracja 11: przekazanie planu plikiem (F6.1, D4 „na teraz”). */

const Ajv2020 = ((Ajv2020Module as unknown as { default?: unknown }).default ?? Ajv2020Module) as typeof Ajv2020Module
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as typeof addFormatsModule
const ajv = new Ajv2020({ allErrors: true, strict: false })
addFormats(ajv)
const validProgram = ajv.compile(JSON.parse(readFileSync(fileURLToPath(new URL('../../docs/contracts/program.schema.json', import.meta.url)), 'utf-8')))

let n = 0
const devices = () => {
  const k = n++
  return { author: () => useDatabase(`share-a${k}`), friend: () => useDatabase(`share-b${k}`) }
}

async function authorPlan() {
  const dl = await data.ensureExercise('Martwy ciąg')
  const pu = await data.ensureExercise('Podciąganie')
  const lat = await data.ensureExercise('Ściąganie drążka')
  const v1 = await data.savePlan('FBW', [
    { ...data.newDay('A'), items: [{ exerciseId: dl.id, sets: 3, reps: '4–8', rir: '1–2', stepKg: 5 }] },
  ], undefined, undefined, 'Zasady: dokładaj po górze przedziału.')
  return data.savePlan('FBW', [
    { ...data.newDay('A'), items: [{ exerciseId: dl.id, sets: 3, reps: '6–10', rir: '1–2', stepKg: 5, stepText: null }] },
    { ...data.newDay('B'), items: [{ exerciseId: pu.id, sets: 4, reps: '5–8', variant: 'nachwyt', alternatives: [{ exerciseId: lat.id, note: 'gdy zajęte' }] }] },
  ], 'więcej objętości', v1.lineageId ?? v1.id)
}

describe('przekazanie planu', () => {
  it('plik to jeden dokument trener.program/3 z bieżącą wersją planu, zgodny ze schematem', async () => {
    devices().author()
    const p = await authorPlan()
    const { name, doc } = await data.planFile(p.lineageId ?? p.id)
    expect(name).toBe('FBW')
    expect(validProgram(doc) ? [] : validProgram.errors).toEqual([])
    expect(doc.schema).toBe('trener.program/3')
    expect(doc.days.map((d) => d.label)).toEqual(['A', 'B'])
    expect(doc.days[0].exercises[0].prescription?.reps_min).toBe(6)
    expect(doc.description).toBe('Zasady: dokładaj po górze przedziału.')
  })

  it('wczytanie u drugiej osoby: nowy plan, ćwiczenia po nazwie lub aliasie, brakujące dopisane, recepta zachowana', async () => {
    const d = devices()
    d.author()
    const p = await authorPlan()
    const { doc } = await data.planFile(p.lineageId ?? p.id)
    const file = JSON.parse(JSON.stringify(doc))

    d.friend()
    const own = await data.saveExercise(null, { name: 'Wyciąg górny', mode: 'weight', defaultVariant: null, note: null })
    await data.saveExercise(own.id, { name: 'Ściąganie drążka', mode: 'weight', defaultVariant: null, note: null })
    await data.ensureExercise('martwy ciąg')       // ta sama nazwa, inna wielkość liter
    const mine = await data.savePlan('Mój', [{ ...data.newDay('A'), items: [] }])

    const r = await data.importPlanFile(file)
    expect(r.created).toEqual(['Podciąganie'])
    expect(r.exercises).toBe(3)
    expect(r.plan.name).toBe('FBW')
    expect(r.plan.status).toBe('archived')                 // aktywny zostaje mój plan
    expect((await data.currentPlan())?.id).toBe(mine.id)
    expect(r.plan.reason).toBe('wczytany z pliku')
    expect(r.plan.description).toBe('Zasady: dokładaj po górze przedziału.')
    expect(r.plan.lineageId ?? r.plan.id).not.toBe(doc.id)  // nowy plan, nie wersja cudzego
    const names = await data.exerciseMap()
    const [a, b] = r.plan.days
    expect([a.items[0].reps, a.items[0].rir, a.items[0].stepKg, names.get(a.items[0].exerciseId)?.name]).toEqual(['6–10', '1–2', 5, 'martwy ciąg'])   // nazwa z biblioteki odbiorcy
    expect([b.items[0].variant, b.items[0].alternatives[0].exerciseId, b.items[0].alternatives[0].note]).toEqual(['nachwyt', own.id, 'gdy zajęte'])
    expect(new Set(r.plan.days.map((x) => x.id)).size).toBe(2)
    expect(await db.sessions.count()).toBe(0)
  })

  it('pierwszy plan na pustym koncie staje się aktywny; ta sama nazwa dostaje dopisek', async () => {
    const d = devices()
    d.author()
    const p = await authorPlan()
    const { doc } = await data.planFile(p.lineageId ?? p.id)
    d.friend()
    const first = await data.importPlanFile(doc)
    expect((await data.currentPlan())?.id).toBe(first.plan.id)
    const again = await data.importPlanFile(doc)
    expect(again.plan.name).toBe('FBW (wczytany)')
    expect((await data.latestPlans()).length).toBe(2)
  })

  it('czyta też trener.program/1; odrzuca inne pliki zrozumiałym komunikatem i niczego nie zapisuje', async () => {
    devices().friend()
    const v1 = JSON.parse(readFileSync(fileURLToPath(new URL('../../docs/contracts/example-program-2.json', import.meta.url)), 'utf-8'))
    const old = { ...v1, schema: 'trener.program/1' }
    const r = await data.importPlanFile(old)
    expect(r.plan.days.length).toBe(v1.days.length)
    const plans = await db.plans.count()
    await expect(data.importPlanFile({ format: 'trener.export/1', programs: [], sessions: [] })).rejects.toThrow(/Ustawieniach/)
    await expect(data.importPlanFile({ schema: 'trener.session/2' })).rejects.toThrow(/nie jest plik planu/)
    await expect(data.importPlanFile({ schema: 'trener.program/2', days: [{ exercises: [{ name: ' ' }] }] })).rejects.toThrow(/bez nazwy/)
    expect(await db.plans.count()).toBe(plans)
  })
})
