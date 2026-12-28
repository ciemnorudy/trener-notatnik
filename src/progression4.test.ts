import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import Ajv2020Module from 'ajv/dist/2020'
import addFormatsModule from 'ajv-formats'
import { useDatabase, type SetRow } from './db'
import * as data from './data'
import { fromContractDays, fromContractDefault } from './contract'
import { progressionTarget, repsWord, rulePreview, withPlanRule, type SlotPlan } from './logic'
import { repStepNote, ruleChip, ruleKind, ruleLine } from './pages/PlanRule'

/** Panel progresji (trener.program/4, decyzja Pawła 29.12): reguła planu, „Własna” (zdanie i kroki), podgląd. */

const Ajv2020 = ((Ajv2020Module as unknown as { default?: unknown }).default ?? Ajv2020Module) as typeof Ajv2020Module
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as typeof addFormatsModule
const read = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../docs/contracts/${name}`, import.meta.url)), 'utf-8'))
const ajv = new Ajv2020({ allErrors: true, strict: false })
addFormats(ajv)
const v4 = ajv.compile(read('program.schema.json'))

let n = 0
beforeEach(() => { useDatabase(`p4-${n++}`) })

const S = (k: number, ...reps: number[]): SetRow[] => reps.map((r) => ({ reps: r, kg: k }))

describe('Własna — zdanie: o ile powtórzeń i w której serii', () => {
  const base: SlotPlan = { sets: 3, reps: '4–8', stepKg: 2.5 }
  it('+2 powtórzenia w najsłabszej serii, nie ponad górę', () => {
    const two = { ...base, progression: { type: 'ladder' as const, repStep: 2 } }
    expect(progressionTarget('weight', two, S(80, 5, 5, 5))).toMatchObject({ perSet: [7, 5, 5], status: 'hold' })
    expect(progressionTarget('weight', two, S(80, 8, 8, 7))).toMatchObject({ perSet: [8, 8, 8] })
  })
  it('wszystkie serie razem: od najsłabszej, żadna seria nie spada', () => {
    const all = { ...base, progression: { type: 'ladder' as const, spread: 'all' as const } }
    expect(progressionTarget('weight', all, S(80, 5, 5, 5))).toMatchObject({ perSet: [6, 6, 6], status: 'hold' })
    expect(progressionTarget('weight', all, S(80, 7, 5, 5))).toMatchObject({ perSet: [7, 6, 6] })
    expect(progressionTarget('weight', all, S(80, 8, 8, 8))).toMatchObject({ perSet: [4, 4, 4], kg: 82.5, status: 'progress' })
  })
  it('„nic nie rób” (bez reakcji): poniżej dołu cel stoi na dole przedziału, ciężar bez zmian', () => {
    expect(progressionTarget('weight', base, S(80, 4, 3, 3), { history: [S(80, 4, 3, 3), S(80, 4, 3, 3)] })).toMatchObject({ perSet: [4, 4, 4], kg: 80, status: 'hold' })
  })
})

describe('reguła planu (domyślna progresja)', () => {
  const def = { progression: { type: 'linear' as const }, stepKg: 2.5 }
  it('pozycja bez własnej reguły dziedziczy regułę i skok planu; własny skok zostaje', () => {
    expect(withPlanRule({ sets: 3, reps: '5' }, def)).toMatchObject({ progression: { type: 'linear' }, stepKg: 2.5 })
    expect(withPlanRule({ sets: 3, reps: '5', stepKg: 5 }, def)).toMatchObject({ progression: { type: 'linear' }, stepKg: 5 })
  })
  it('własna reguła i rozpisane kroki nie dziedziczą; brak reguły planu = bez zmian', () => {
    const own = { sets: 3, reps: '4–6', progression: { type: 'none' as const } }
    expect(withPlanRule(own, def)).toBe(own)
    const steps = { sets: 3, ladder: ['3x6', '3x8'] }
    expect(withPlanRule(steps, def)).toBe(steps)
    expect(withPlanRule({ sets: 3 }, null)).toEqual({ sets: 3 })
  })
  it('cel na sali liczy się z reguły planu; zapis planu i aktywacja zachowują regułę', async () => {
    const ex = await data.ensureExercise('Wyciskanie')
    const plan = await data.savePlan('FBW', [{ ...data.newDay('A'), items: [{ exerciseId: ex.id, sets: 3, reps: '5', load: '60' }] }], undefined, null, '', def)
    const s = await data.startSession(plan, plan.days[0].id)
    const e = (await data.sessionEntries(s.id))[0]
    await data.updateEntry(e.id, { sets: S(60, 5, 5, 5) })
    await data.finishSession(s.id)
    await new Promise((r) => setTimeout(r, 5))
    const s2 = await data.startSession(plan, plan.days[0].id)
    const e2 = (await data.sessionEntries(s2.id))[0]
    expect(await data.targetFor(e2, s2)).toMatchObject({ rule: 'linear', kg: 62.5, status: 'progress' })
    const b = await data.savePlan('Inny', [data.newDay('A')], undefined, null)
    await data.activatePlan(b.lineageId!)
    expect((await data.planById(plan.lineageId!))?.defaultRule).toEqual(def)
    const again = await data.savePlan('FBW', plan.days, 'bez zmian reguły', plan.lineageId)
    expect(again.defaultRule).toEqual(def)
    const cleared = await data.savePlan('FBW', plan.days, 'bez reguły', plan.lineageId, undefined, null)
    expect(cleared.defaultRule).toBeNull()
  })
})

describe('kontrakt trener.program/4', () => {
  it('reguła planu, rep_step i spread przechodzą schemat i wracają bez strat; plik z regułą planu się wczytuje', async () => {
    const ex = await data.ensureExercise('Przysiad')
    const plan = await data.savePlan('FBW', [{ ...data.newDay('A'), items: [
      { exerciseId: ex.id, sets: 3, reps: '4–6', progression: { type: 'ladder', repStep: 2, spread: 'all', fail: { after: 2, action: { kind: 'minus_pct', pct: 10, roundKg: 2.5 } } } },
    ] }], undefined, null, '', { progression: { type: 'ladder' }, stepKg: 2.5 })
    const [doc] = (await data.exportContract()).programs
    expect(v4(doc) ? [] : v4.errors).toEqual([])
    expect(doc.default_progression).toMatchObject({ progression: { type: 'ladder' }, step_kg: 2.5 })
    expect(doc.days[0].exercises[0].prescription?.progression).toMatchObject({ rep_step: 2, spread: 'all' })
    expect(fromContractDefault(doc)).toMatchObject({ progression: { type: 'ladder' }, stepKg: 2.5 })
    const days = fromContractDays(doc, (l) => plan.days.find((d) => d.name === l)!.id)
    expect(days[0].items[0].progression).toMatchObject({ type: 'ladder', repStep: 2, spread: 'all' })
    expect(fromContractDefault({ default_progression: null })).toBeNull()
    expect(fromContractDefault({})).toBeNull()

    useDatabase(`p4-file-${n++}`)
    const r = await data.importPlanFile(read('example-program.json'))
    expect(r.plan.defaultRule).toMatchObject({ progression: { type: 'ladder' }, stepKg: 2.5 })
  })
  it('plan bez reguły planu zapisuje default_progression: null (zgodnie ze schematem)', async () => {
    const ex = await data.ensureExercise('Przysiad')
    await data.savePlan('FBW', [{ ...data.newDay('A'), items: [{ exerciseId: ex.id, sets: 3, reps: '4–6' }] }], undefined, null)
    const [doc] = (await data.exportContract()).programs
    expect(doc.default_progression).toBeNull()
    expect(v4(doc) ? [] : v4.errors).toEqual([])
  })
})

describe('podgląd każdej reguły (panel progresji)', () => {
  const txt = (x: SlotPlan) => rulePreview(x).map((l) => l.text)
  it('ciężar co trening: trzy skoki; ciężar widać, gdy plan go zna', () => {
    expect(txt({ sets: 3, reps: '5', stepKg: 2.5, load: '100', progression: { type: 'linear' } }))
      .toEqual(['3 × 5 × 100 kg', '3 × 5 × 102,5 kg', '3 × 5 × 105 kg', '3 × 5 × 107,5 kg'])
  })
  it('suma powtórzeń: cel rozłożony, po zrobieniu sumy skok', () => {
    expect(txt({ sets: 3, stepKg: 2.5, progression: { type: 'sum', sumTarget: 30 } })).toEqual(['3 × 10 (razem 30)', '+2,5 kg: 3 × 10 (razem 30)'])
  })
  it('rozpisane kroki: po kolei, po ostatnim skok; razem: wszystkie serie naraz', () => {
    expect(txt({ sets: 3, stepKg: 2.5, ladder: ['3x6', '3x8', '3x10'] })).toEqual(['3 × 6', '3 × 8', '3 × 10', '+2,5 kg: 3 × 6'])
    expect(txt({ sets: 3, reps: '8–10', stepKg: 2, progression: { type: 'ladder', spread: 'all' } })).toEqual(['8, 8, 8', '9, 9, 9', '10, 10, 10', '+2 kg: 8, 8, 8'])
  })
  it('długi podgląd skrócony do początku i końca; bez progresji pusto', () => {
    const long = rulePreview({ sets: 3, reps: '6–12', stepKg: 2.5 })
    expect(long.length).toBe(7)
    expect(long[4].text).toBe('…')
    expect(long.at(-1)).toMatchObject({ jump: true, text: '+2,5 kg: 6, 6, 6' })
    expect(rulePreview({ sets: 3, reps: '6–12', progression: { type: 'none' } })).toEqual([])
  })
})

describe('nazwy i linijka reguły w planie', () => {
  it('rodzaj: jak w planie, gotowe rodzaje, Własna i kroki', () => {
    expect(ruleKind({})).toBe('plan')
    expect(ruleKind({}, false)).toBe('double')
    expect(ruleKind({ progression: { type: 'ladder', spread: 'all' } })).toBe('together')
    expect(ruleKind({ progression: { type: 'ladder', repStep: 2 } })).toBe('double')
    expect(ruleKind({ progression: { type: 'ladder', repStep: 3, spread: 'all' } })).toBe('together')
    expect(ruleKind({ ladder: ['3x6', '3x8'] })).toBe('steps')
    expect(ruleKind({ progression: { type: 'linear' } })).toBe('linear')
  })
  it('linijka pod ćwiczeniem mówi, co działa, i czy to wyjątek od planu', () => {
    const def = { progression: { type: 'linear' as const }, stepKg: 2.5 }
    expect(ruleChip({ sets: 3, reps: '5' }, def)).toEqual({ text: 'Ciężar co trening · jak w planie · +2,5 kg co trening', own: false })
    expect(ruleChip({ sets: 3, reps: '4–6', stepKg: 2.5, progression: { type: 'ladder' } }, def)).toEqual({ text: 'Powtórzenia, potem ciężar · skok 2,5 kg', own: true })
    expect(ruleChip({ sets: 3, reps: '6–10', stepKg: 2.5, progression: { type: 'ladder', repStep: 2 } }, def).text).toBe('Powtórzenia, potem ciężar · +2 powt. · skok 2,5 kg')
    expect(ruleChip({ sets: 3, reps: '6–10' }, { progression: { type: 'ladder', repStep: 3, spread: 'all' }, stepKg: 5 }).text).toBe('Powtórzenia razem, potem ciężar · jak w planie · +3 powt. · skok 5 kg')
    expect(ruleChip({ sets: 4, progression: { type: 'sum', sumTarget: 30, fail: { after: 2, action: { kind: 'back_to_prev' } } } }, null).text)
      .toBe('Suma powtórzeń · 30 razem · bez skoku · gdy nie wychodzi: cofnij skok')
  })
  it('odmiana i +N przy regule planu', () => {
    expect([1, 2, 4, 5, 12, 22].map(repsWord)).toEqual(['powtórzenie', 'powtórzenia', 'powtórzenia', 'powtórzeń', 'powtórzeń', 'powtórzenia'])
    expect(ruleLine({ sets: 3, reps: '6–10', stepKg: 2.5, progression: { type: 'ladder', repStep: 5 } })).toContain('dokładasz 5 powtórzeń w najsłabszej serii')
    expect(repStepNote({ type: 'ladder', repStep: 3 })).toBe(' · +3 powt.')
    expect(repStepNote({ type: 'ladder' })).toBe('')
    expect(repStepNote({ type: 'linear', repStep: 3 })).toBe('')
  })
  it('zdanie reguły: Własna i „nic nie rób”', () => {
    expect(ruleLine({ sets: 3, reps: '4–6', stepKg: 2.5, progression: { type: 'ladder', repStep: 2, spread: 'all' } }))
      .toMatch(/^Na każdym treningu dokładasz 2 powtórzenia w każdej serii \(od najsłabszej\)\. Gdy wszystkie 3 serie dojdą do 6: dokładasz 2,5 kg i wracasz do 4 powtórzeń w każdej serii\. Gdy nie wychodzi: zostajesz na tym samym celu, aż go zrobisz\./)
  })
})
