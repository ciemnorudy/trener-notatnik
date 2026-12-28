import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import Ajv2020Module from 'ajv/dist/2020'
import addFormatsModule from 'ajv-formats'
import { db, useDatabase, type Progression, type SetRow } from './db'
import * as data from './data'
import { fromContractDays, fromContractSession, toContractSession } from './contract'
import { applyChecks, incomplete, parseStages, slotCount, watermark, withPerSet, progressionPreview, progressionTarget, ruleSets, type SlotPlan } from './logic'

const Ajv2020 = ((Ajv2020Module as unknown as { default?: unknown }).default ?? Ajv2020Module) as typeof Ajv2020Module
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as typeof addFormatsModule
const read = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../docs/contracts/${name}`, import.meta.url)), 'utf-8'))
const ajv = new Ajv2020({ allErrors: true, strict: false })
addFormats(ajv)
const vProgram = ajv.compile(read('program.schema.json'))
const vSession = ajv.compile(read('session.schema.json'))

let n = 0
beforeEach(() => { useDatabase(`prog-${n++}`) })

const S = (k: number, ...reps: number[]): SetRow[] => reps.map((r) => ({ reps: r, kg: k }))
const P = (p: Partial<Progression>): Progression => ({ type: 'ladder', ...p })

describe('reguły progresji (P2, trener.program/3)', () => {
  it('ladder bez pola progression działa jak dotąd (PROG-001)', () => {
    const it_: SlotPlan = { sets: 3, reps: '6–8', stepKg: 2.5 }
    expect(progressionTarget('weight', it_, S(60, 8, 8, 8))).toMatchObject({ reps: 6, kg: 62.5, status: 'progress', rule: 'ladder' })
    expect(progressionTarget('weight', { ...it_, progression: P({ type: 'none' }) }, S(60, 8, 8, 8))).toBeNull()
  })

  it('linear: 3×5, skok po jednej zaliczonej sesji; succ_needed 2 wymaga dwóch z rzędu', () => {
    const lin: SlotPlan = { sets: 3, reps: '5', stepKg: 2.5, progression: P({ type: 'linear' }) }
    expect(progressionTarget('weight', lin, S(100, 5, 5, 5))).toMatchObject({ sets: 3, reps: 5, kg: 102.5, status: 'progress', rule: 'linear' })
    expect(progressionTarget('weight', lin, S(100, 5, 5, 4))).toMatchObject({ kg: 100, status: 'hold' })
    const two = { ...lin, progression: P({ type: 'linear', succNeeded: 2 }) }
    expect(progressionTarget('weight', two, S(100, 5, 5, 5), { history: [S(100, 5, 5, 5)] })).toMatchObject({ kg: 100, status: 'hold' })
    expect(progressionTarget('weight', two, S(100, 5, 5, 5), { history: [S(100, 5, 5, 5), S(100, 5, 5, 5)] })).toMatchObject({ kg: 102.5, status: 'progress' })
  })

  it('sum: suma powtórzeń na ciężarze roboczym ≥ celu → skok, inaczej równo rozłożony cel', () => {
    const sum: SlotPlan = { sets: 3, stepKg: 2, progression: P({ type: 'sum', sumTarget: 30 }) }
    expect(progressionTarget('weight', sum, S(20, 12, 10, 8))).toMatchObject({ kg: 22, status: 'progress', rule: 'sum' })
    expect(progressionTarget('weight', sum, S(20, 10, 9, 8))).toMatchObject({ kg: 20, status: 'hold', sets: 3, reps: 10 })
  })

  it('staged: porażka → następny schemat przy tym samym ciężarze; po ostatnim −10% (on_exhaust)', () => {
    const st: SlotPlan = { stepKg: 5, progression: P({ type: 'staged', stages: ['5x3+', '6x2+', '10x1+'], onExhaust: { kind: 'minus_pct', pct: 10, roundKg: 2.5 } }) }
    expect(parseStages(st.progression!.stages)).toEqual([{ sets: 5, reps: 3 }, { sets: 6, reps: 2 }, { sets: 10, reps: 1 }])
    expect(progressionTarget('weight', st, S(100, 3, 3, 3, 3, 4))).toMatchObject({ sets: 5, reps: 3, kg: 105, status: 'progress', rule: 'staged' })
    expect(progressionTarget('weight', st, S(100, 3, 3, 3, 2, 2))).toMatchObject({ sets: 6, reps: 2, kg: 100, status: 'stage' })
    expect(progressionTarget('weight', st, S(100, 1, 1, 1, 1, 1, 1, 1, 1, 1))).toMatchObject({ kg: 90, status: 'fail' })
  })

  it('porażka (fail): 2× poniżej pierwszego szczebla → powrót do poprzedniego ciężaru, minus_pct z zaokrągleniem', () => {
    const base: SlotPlan = { sets: 3, reps: '6–8', stepKg: 2.5 }
    const back = { ...base, progression: P({ fail: { after: 2, action: { kind: 'back_to_prev' } } }) }
    const hist = [S(62.5, 6, 5, 5), S(62.5, 6, 5, 4), S(60, 8, 8, 8)]
    expect(progressionTarget('weight', back, hist[0], { history: hist })).toMatchObject({ kg: 60, status: 'fail', reps: 8 })
    // jedna porażka to jeszcze nie reakcja
    expect(progressionTarget('weight', back, hist[0], { history: [hist[0], hist[2]] })).toMatchObject({ kg: 62.5, status: 'hold' })
    const pct = { ...base, progression: P({ fail: { after: 2, action: { kind: 'minus_pct', pct: 10, roundKg: 2.5 } } }) }
    expect(progressionTarget('weight', pct, hist[0], { history: hist })).toMatchObject({ kg: 55, reps: 6, status: 'fail' })
  })

  it('odciążenie: minus_pct zwiększa pomoc maszyny (zaokrąglenie w górę)', () => {
    const it_: SlotPlan = { sets: 3, reps: '6–8', stepKg: 5, progression: P({ fail: { after: 1, action: { kind: 'minus_pct', pct: 10, roundKg: 5 } } }) }
    expect(progressionTarget('weight', it_, S(40, 5, 5, 4), { counterweight: true })).toMatchObject({ kg: 45, status: 'fail' })
  })

  it('próg przerwy z planu (break_days) zamiast domyślnych 21 dni', () => {
    const it_: SlotPlan = { sets: 3, reps: '6–8', stepKg: 2.5, progression: P({ breakDays: 10 }) }
    expect(progressionTarget('weight', it_, S(60, 8, 8, 8), { daysSince: 12 })).toMatchObject({ kg: 60, status: 'break' })
    expect(progressionTarget('weight', it_, S(60, 8, 8, 8), { daysSince: 9 })).toMatchObject({ kg: 62.5, status: 'progress' })
  })
})

describe('typ serii i RIR (P6)', () => {
  it('sygnał literówki nie porównuje z rozgrzewką: 60 kg po sesji „10×40 rozgrzewka + 8×60” nie jest podejrzane', () => {
    const prev: SetRow[] = [{ reps: 10, kg: 40, kind: 'warmup' }, ...S(60, 8)]
    expect(applyChecks(S(60, 8, 8, 8), prev).map((x) => x.flag)).toEqual([null, null, null])
    expect(applyChecks([{ reps: 10, kg: 20, kind: 'warmup' }, ...S(60, 8)], S(40, 8)).map((x) => x.flag)).toEqual([null, 'suspect'])
  })
  it('rozgrzewka i drop nie liczą się do reguły ani do kompletu serii; back-off tylko bez serii głównych', () => {
    const sets: SetRow[] = [{ reps: 10, kg: 40, kind: 'warmup' }, ...S(60, 8, 8, 8), { reps: 12, kg: 40, kind: 'drop' }]
    expect(ruleSets(sets).length).toBe(3)
    expect(progressionTarget('weight', { sets: 3, reps: '6–8', stepKg: 2.5 }, sets)).toMatchObject({ kg: 62.5, status: 'progress' })
    expect(ruleSets([{ reps: 5, kg: 100, kind: 'top' }, { reps: 8, kg: 80, kind: 'backoff' }])).toHaveLength(1)
    expect(slotCount(3, 0, [{ reps: 10, kg: 40, kind: 'warmup' }, ...S(60, 8)], 3)).toBe(4)
    expect(incomplete({ sets: [{ reps: 10, kg: 40, kind: 'warmup' }, ...S(60, 8)], events: [], mode: 'quick' } as never, 2)).toMatchObject({ done: 1, expected: 2 })
  })
})

describe('warstwa danych i kontrakt (P3–P5)', () => {
  async function setup(progression?: Progression) {
    const ex = await data.ensureExercise('Wyciskanie')
    const alt = await data.ensureExercise('Wyciskanie hantli')
    const plan = await data.savePlan('FBW', [{ ...data.newDay('A'), items: [
      { exerciseId: ex.id, sets: 3, reps: '6–8', stepKg: 2.5, role: 'główne', progression: progression ?? null,
        alternatives: [{ exerciseId: alt.id, variant: null, note: null, sets: 3, reps: '10–12', stepKg: 2 }] },
    ] }])
    return { ex, alt, plan, dayId: plan.days[0].id }
  }

  it('cel zapisuje się przy pierwszej serii i nie zmienia przy kolejnych; rola idzie z planu; kontrakt /4 przechodzi schemat', async () => {
    const { plan, dayId } = await setup()
    const s1 = await data.startSession(plan, dayId)
    const e1 = (await data.sessionEntries(s1.id))[0]
    expect(e1.role).toBe('główne')
    await data.updateEntry(e1.id, { sets: S(60, 8, 8, 8) })
    expect((await db.entries.get(e1.id))!.target).toMatchObject({ status: 'start', rule: 'ladder' })
    await data.finishSession(s1.id)
    const s2 = await data.startSession(plan, dayId)
    const e2 = (await data.sessionEntries(s2.id))[0]
    await data.updateEntry(e2.id, { sets: [{ reps: 10, kg: 40, kind: 'warmup' }] })
    expect((await db.entries.get(e2.id))!.target).toBeUndefined()           // rozgrzewka to jeszcze nie pierwsza seria
    await data.updateEntry(e2.id, { sets: [{ reps: 10, kg: 40, kind: 'warmup' }, { reps: 6, kg: 62.5, rir: 2 }] })
    const saved = (await db.entries.get(e2.id))!.target
    expect(saved).toMatchObject({ reps: 6, sets: 3, kg: 62.5, status: 'progress', rule: 'ladder', programRev: plan.version })
    await data.updateEntry(e2.id, { sets: [{ reps: 10, kg: 40, kind: 'warmup' }, ...S(62.5, 6, 6, 6)] })
    expect((await db.entries.get(e2.id))!.target).toEqual(saved)
    const names = await data.exerciseMap()
    const plans = new Map((await db.plans.toArray()).map((p) => [p.id, p]))
    const who = { userId: '00000000-0000-4000-8000-000000000001', deviceId: '00000000-0000-4000-8000-000000000002' }
    const doc = toContractSession((await db.sessions.get(s2.id))!, await data.sessionEntries(s2.id), names, plans, who)
    expect(vSession(doc) ? [] : vSession.errors).toEqual([])
    expect(doc.exercises[0]).toMatchObject({ role: 'główne', target: { status: 'progress', rule: 'ladder', kg: 62.5 } })
    expect(doc.exercises[0].sets[0]).toMatchObject({ kind: 'warmup' })
    expect(doc.exercises[0].sets[1].kind).toBeUndefined()
    const back = fromContractSession(doc, { planId: null, dayId: null })
    expect(back.entries[0]).toMatchObject({ role: 'główne', target: { status: 'progress', programRev: plan.version } })
    expect(back.entries[0].sets[0].kind).toBe('warmup')
  })

  it('zamiana na alternatywę z własną receptą: cel z recepty alternatywy (P5)', async () => {
    const { alt, plan, dayId } = await setup()
    const s = await data.startSession(plan, dayId)
    const e = (await data.sessionEntries(s.id))[0]
    const t = await data.targetFor({ ...e, exerciseId: alt.id }, s)
    expect(t).toMatchObject({ reps: 10, sets: 3, status: 'start' })
  })

  it('klucz historii variant: cel liczony tylko z tego samego wariantu (P4)', async () => {
    const { ex, plan, dayId } = await setup(P({ historyKey: 'variant' }))
    const one = async (variant: string, sets: SetRow[]) => {
      const s = await data.startSession(plan, dayId)
      const e = (await data.sessionEntries(s.id))[0]
      await data.updateEntry(e.id, { variant, sets })
      await data.finishSession(s.id)
      await new Promise((r) => setTimeout(r, 5))          // różny sortKey sesji
    }
    await one('wąsko', S(50, 8, 8, 8))
    await one('szeroko', S(55, 6, 6, 6))
    const s = await data.startSession(plan, dayId)
    const e = (await data.sessionEntries(s.id))[0]
    expect(await data.targetFor({ ...e, variant: 'wąsko' }, s)).toMatchObject({ kg: 52.5, status: 'progress' })
    expect(await data.targetFor({ ...e, variant: 'szeroko' }, s)).toMatchObject({ kg: 55, reps: 7, status: 'hold' })
    expect((await data.targetHistory(ex.id, s.sortKey)).entries).toHaveLength(2)
  })

  it('plan /3: reguła, rola i recepta alternatywy przechodzą schemat i wracają bez strat; plik zakłada ćwiczenia z trybem', async () => {
    const prog = P({ type: 'linear', succNeeded: 2, fail: { after: 3, action: { kind: 'minus_pct', pct: 10, roundKg: 2.5 } }, historyKey: 'slot', breakDays: 14 })
    const { plan } = await setup(prog)
    const [doc] = (await data.exportContract()).programs
    expect(vProgram(doc) ? [] : vProgram.errors).toEqual([])
    const x = doc.days[0].exercises[0]
    expect(x).toMatchObject({ role: 'główne', exercise_mode: 'weight', counterweight: false })
    expect(x.prescription?.progression).toMatchObject({ type: 'linear', succ_needed: 2, history_key: 'slot', break_days: 14, fail: { after: 3, action: { kind: 'minus_pct', pct: 10, round_kg: 2.5 } } })
    expect(x.alternatives?.[0].prescription).toMatchObject({ sets: 3, reps_min: 10, reps_max: 12, step_kg: 2 })
    const days = fromContractDays(doc, (l) => plan.days.find((d) => d.name === l)!.id)
    expect(days[0].items[0]).toMatchObject({ role: 'główne', progression: { type: 'linear', succNeeded: 2, historyKey: 'slot', breakDays: 14, fail: { after: 3, action: { kind: 'minus_pct', pct: 10, roundKg: 2.5 } } } })
    expect(days[0].items[0].alternatives?.[0]).toMatchObject({ sets: 3, reps: '10–12', stepKg: 2 })

    useDatabase(`prog-friend-${n++}`)
    const file = { ...read('example-program.json') }
    const r = await data.importPlanFile(file)
    const exs = await db.exercises.toArray()
    const cw = file.days.flatMap((d: { exercises: { name: string; counterweight?: boolean }[] }) => d.exercises).find((e: { counterweight?: boolean }) => e.counterweight)
    if (cw) expect(exs.find((e) => e.name === cw.name)?.counterweight).toBe(true)
    expect(r.plan.days.length).toBe(file.days.length)
  })
})

describe('prosta progresja: +1 powtórzenie na trening, skok gdy wszystkie serie na górze (Paweł 28.12)', () => {
  const sq: SlotPlan = { sets: 3, reps: '4–6', stepKg: 2.5 }
  const goal = (prev: SetRow[]) => progressionTarget('weight', sq, prev)
  it('5,5,5 → 6,5,5 → 6,6,5 → 6,6,6 → +2,5 kg i 4,4,4', () => {
    expect(goal(S(80, 5, 5, 5))).toMatchObject({ perSet: [6, 5, 5], kg: 80, status: 'hold' })
    expect(goal(S(80, 6, 5, 5))).toMatchObject({ perSet: [6, 6, 5], kg: 80 })
    expect(goal(S(80, 6, 6, 5))).toMatchObject({ perSet: [6, 6, 6], kg: 80 })
    expect(goal(S(80, 6, 6, 6))).toMatchObject({ perSet: [4, 4, 4], kg: 82.5, status: 'progress' })
  })
  it('kratki dostają cel swojej serii', () => {
    expect([0, 1, 2].map((i) => watermark('weight', sq, S(80, 6, 5, 5), i)?.reps)).toEqual([6, 6, 5])
  })
  it('seria poniżej dołu: najpierw dół przedziału, bez dokładania; brakująca seria liczy się jak 0', () => {
    expect(goal(S(82.5, 5, 4, 3))).toMatchObject({ perSet: [5, 4, 4], status: 'hold' })
    expect(goal(S(82.5, 5, 5))).toMatchObject({ perSet: [5, 5, 4] })
  })
  it('więcej powtórzeń niż góra liczy się jak góra; przerwa: bez dokładania', () => {
    expect(goal(S(80, 8, 5, 5))).toMatchObject({ perSet: [6, 6, 5] })
    expect(progressionTarget('weight', sq, S(80, 5, 5, 5), { daysSince: 30 })).toMatchObject({ perSet: [5, 5, 5], status: 'break' })
  })
  it('własne szczeble w planie dalej działają po staremu', () => {
    expect(progressionTarget('weight', { ...sq, ladder: ['3x4', '3x6'] }, S(80, 6, 5, 5))).toMatchObject({ reps: 6, sets: 3 })
    expect(progressionTarget('weight', { ...sq, ladder: ['3x4', '3x6'] }, S(80, 6, 5, 5))?.perSet).toBeUndefined()
  })
})

describe('podgląd prostej progresji w edytorze planu', () => {
  it('od dołu przedziału do skoku, tym samym kodem co kratki', () => {
    expect(progressionPreview({ sets: 2, reps: '4–6', stepKg: 2.5 })).toEqual(['4, 4', '5, 4', '5, 5', '6, 5', '6, 6', '+2,5 kg: 4, 4'])
    expect(progressionPreview({ sets: 2, reps: '4–5', stepKg: 5 }, true)).toEqual(['4, 4', '5, 4', '5, 5', '−5 kg: 4, 4'])
    expect(progressionPreview({ sets: 2, reps: '4–5', stepText: 'lżejsza guma' })).toEqual(['4, 4', '5, 4', '5, 5', 'dalej: lżejsza guma'])
    expect(progressionPreview({ sets: 3, reps: '4–6', ladder: ['3x4', '3x6'] })).toEqual([])
  })
})

describe('poprawki po przeglądzie (28.12)', () => {
  it('cel z drugiego urządzenia bez rozpisania bierze perSet z celu liczonego na miejscu, gdy to ten sam cel', () => {
    const calc = progressionTarget('weight', { sets: 3, reps: '4–6', stepKg: 2.5 }, S(80, 5, 5, 5))!
    expect(withPerSet({ reps: 6, kg: 80, status: 'hold' as const }, calc).perSet).toEqual([6, 5, 5])
    expect(withPerSet({ reps: 6, kg: 82.5, status: 'hold' as const }, calc).perSet).toBeUndefined()
  })
  it('podgląd dla ćwiczenia bez kg nie obiecuje skoku; odciążenie 0 kg kończy się na górze, bez pętli', () => {
    expect(progressionPreview({ sets: 1, reps: '4–5', stepKg: 2.5 }, false, 'bodyweight').at(-1)).toBe('góra — bez skoku zostajesz')
    expect(progressionTarget('weight', { sets: 2, reps: '4–5', stepKg: 5 }, S(0, 5, 5), { counterweight: true })).toMatchObject({ status: 'top', kg: 0 })
  })
})
