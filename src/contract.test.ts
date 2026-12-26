import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import Ajv2020Module from 'ajv/dist/2020'
import addFormatsModule from 'ajv-formats'
import { db, useDatabase } from './db'
import * as data from './data'
import { fromContractSession, parseReps, toContractSession } from './contract'

/** Eksport aplikacji musi przechodzić walidację kontraktów z ../docs/contracts/ (źródło prawdy). */

const Ajv2020 = ((Ajv2020Module as unknown as { default?: unknown }).default ?? Ajv2020Module) as typeof Ajv2020Module
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as typeof addFormatsModule
const schema = (name: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../docs/contracts/${name}`, import.meta.url)), 'utf-8'))
const ajv = new Ajv2020({ allErrors: true, strict: false })
addFormats(ajv)
const validSession = ajv.compile(schema('session.schema.json'))
const validProgram = ajv.compile(schema('program.schema.json'))

function expectValid(v: typeof validSession, doc: unknown) {
  const ok = v(doc)
  expect(ok ? [] : v.errors).toEqual([])
}

let n = 0
beforeEach(() => { useDatabase(`c${n++}`) })

async function planAB() {
  const sq = await data.ensureExercise('Przysiad')
  const dl = await data.ensureExercise('Martwy ciąg')
  const a = { ...data.newDay('A'), items: [{ exerciseId: dl.id, sets: 3, reps: '4–8' }, { exerciseId: sq.id }] }
  const b = { ...data.newDay('B'), items: [{ exerciseId: sq.id }] }
  return data.savePlan('FBW', [a, b])
}

describe('kontrakt', () => {
  it('sesja z aplikacji: wszystkie przypadki z arkusza przechodzą schemat', async () => {
    const plan = await planAB()
    const s = await data.startSession(plan, plan.days[0].id)
    const [dl, sq] = await data.sessionEntries(s.id)
    await data.updateEntry(dl.id, { sets: [{ reps: 4, kg: 87 }, { reps: 3, kg: 87, note: 'wolne' }], variant: 'Wolny + pas' })
    await data.swapExercise(sq.id, 'Bułgarski przysiad')
    await data.updateEntry(sq.id, { mode: 'text', text: 'po 8 na nogę 2x12kg', note: 'plecy zmęczone' })
    const pull = await data.addExerciseToSession(s.id, 'Podciąganie')
    await data.updateEntry(pull.id, { sets: [{ reps: 5, kg: null, assist: 'czerwona guma' }] })
    const fp = await data.addExerciseToSession(s.id, 'Face pull')
    await data.updateEntry(fp.id, { events: ['Skip', 'Brak sprzętu'] })
    await data.setSessionNote(s.id, 'Deload')
    await data.finishSession(s.id)

    const out = await data.exportContract()
    expect(out.sessions).toHaveLength(1)
    const doc = out.sessions[0]
    expectValid(validSession, doc)
    expect(doc.date_precision).toBe('exact')
    expect(doc.rev).toBeGreaterThan(5)                                    // każda zmiana = nowa rewizja
    expect(doc.plan).toEqual({ program_id: plan.lineageId, program_name: 'FBW', day: 'A' })
    expect(doc.note).toBe('Deload')
    const [e0, e1, e2, e3] = doc.exercises
    expect(e0).toMatchObject({ name: 'Martwy ciąg', variant: 'Wolny + pas', status: 'done', mode: 'sets' })
    expect(e0.sets[1]).toEqual({ order: 1, reps: 3, kg: 87, note: 'wolne' })   // bez flag jakości (K13)
    expect(e1).toMatchObject({ name: 'Bułgarski przysiad', status: 'swapped', swapped_from: 'Przysiad', mode: 'text', text: 'po 8 na nogę 2x12kg' })
    expect(e2.sets[0]).toMatchObject({ reps: 5, kg: null, assist: 'czerwona guma' })
    expect(e3).toMatchObject({ status: 'skipped', note: 'Zdarzenia: Brak sprzętu' })
  })

  it('import bez daty: unknown + ślad źródła', async () => {
    const plan = await planAB()
    await data.importAll({
      format: data.FORMAT, version: 1, exportedAt: '2026-12-18T00:00:00Z',
      data: {
        exercises: [], plans: [], changes: [],
        sessions: [{ id: '8d2e4b10-1a3f-4e55-b0c9-6e7f2d9a3b41', planId: plan.id, dayId: plan.days[0].id, dayName: 'A', startedAt: null, endedAt: null,
          sortKey: 1, source: 'import', dateNote: 'najpóźniej 08.10.2026 · sesja 2', updatedAt: '2026-12-18T00:00:00Z' }],
        entries: [{ id: 'e1', sessionId: '8d2e4b10-1a3f-4e55-b0c9-6e7f2d9a3b41', exerciseId: 'martwy_ciag', order: 0, sortKey: 1, variant: null,
          events: [], note: '', sets: [{ reps: 6, kg: 100 }], text: '6;100', updatedAt: '2026-12-18T00:00:00Z' }],
      },
    })
    const doc = (await data.exportContract()).sessions[0]
    expectValid(validSession, doc)
    expect(doc).toMatchObject({ source: 'import_sheet', date_precision: 'unknown', started_at: null, import_ref: { date_note: 'najpóźniej 08.10.2026 · sesja 2' } })
    expect(doc.exercises[0]).toMatchObject({ mode: 'sets', text: '6;100' })            // K9: serie i surowy zapis
  })

  it('wersje planu = rewizje jednego programu', async () => {
    const v1 = await planAB()
    await data.savePlan('FBW', v1.days.slice(0, 1), 'tylko A')
    const programs = (await data.exportContract()).programs
    expect(programs.map((p) => [p.id, p.rev])).toEqual([[v1.id, 1], [v1.id, 2]])
    for (const p of programs) expectValid(validProgram, p)
    expect(programs[0].days[0].exercises[0].prescription).toMatchObject({ sets: 3, reps_min: 4, reps_max: 8, text: '4–8' })
    expect(programs[0].days[0].exercises[1].prescription).toBeNull()
  })

  it('zamiana po zrobionych seriach: serie zostają przy starym ćwiczeniu', async () => {
    const plan = await planAB()
    const s = await data.startSession(plan, plan.days[0].id)
    const [dl, sq] = await data.sessionEntries(s.id)
    await data.updateEntry(dl.id, { sets: [{ reps: 5, kg: 115 }] })
    const fresh = await data.swapExercise(dl.id, 'Hip thrust')
    expect(fresh.id).not.toBe(dl.id)
    const list = await data.sessionEntries(s.id)
    expect(list.map((e) => e.nameSnapshot)).toEqual(['Martwy ciąg', 'Hip thrust', 'Przysiad'])
    const doc = (await data.exportContract()).sessions[0]
    expectValid(validSession, doc)
    expect(doc.exercises[0]).toMatchObject({ name: 'Martwy ciąg', status: 'done', sets: [{ order: 0, reps: 5, kg: 115 }] })
    expect(doc.exercises[1]).toMatchObject({ name: 'Hip thrust', status: 'swapped', swapped_from: 'Martwy ciąg', sets: [] })
    expect(sq.id).toBe(list[2].id)
  })

  it('tryb tekstowy: ukryte serie nie wychodzą i nie trafiają do skrzynki', async () => {
    const plan = await planAB()
    const s1 = await data.startSession(plan, plan.days[0].id)
    const [a] = await data.sessionEntries(s1.id)
    await data.updateEntry(a.id, { sets: [{ reps: 5, kg: 100 }] })
    await data.finishSession(s1.id)
    await new Promise((r) => setTimeout(r, 2))
    const s2 = await data.startSession(plan, plan.days[0].id)
    const [b] = await data.sessionEntries(s2.id)
    await data.updateEntry(b.id, { sets: [{ reps: 4, kg: 1000 }] })
    expect(await data.inbox()).toHaveLength(1)
    await data.updateEntry(b.id, { mode: 'text', text: 'Smith: 6;35' })
    expect(await data.inbox()).toHaveLength(0)
    const doc = (await data.exportContract()).sessions.find((x) => x.id === s2.id)!
    expect(doc.exercises[0]).toMatchObject({ mode: 'text', text: 'Smith: 6;35', sets: [] })
  })

  it('walidator naprawdę odrzuca złe dokumenty', async () => {
    const plan = await planAB()
    const s = await data.startSession(plan, plan.days[0].id)
    const doc = (await data.exportContract()).sessions[0]
    expectValid(validSession, doc)
    expect(validSession({ ...doc, rev: 0 })).toBe(false)
    expect(validSession({ ...doc, id: 'nie-uuid' })).toBe(false)
    expect(validSession({ ...doc, exercises: [{ ...doc.exercises[0], mode: 'text', text: null }] })).toBe(false)
    expect(s.id).toBe(doc.id)
  })

  it('zakres powtórzeń z tekstu planu', () => {
    expect(parseReps('6–12')).toEqual({ min: 6, max: 12 })
    expect(parseReps('8')).toEqual({ min: 8, max: 8 })
    expect(parseReps('do upadku')).toEqual({ min: null, max: null })
  })
})

describe('kontrakt trener.session/3 (S1, S6, S7, S8)', () => {
  it('status sesji: aktywna i usunięta przechodzą schemat v3; v1 bez statusu czyta się jako aktywna', async () => {
    const plan = await planAB()
    const s = await data.startSession(plan, plan.days[0].id)
    const who = { userId: '00000000-0000-4000-8000-000000000001', deviceId: '00000000-0000-4000-8000-000000000002' }
    const names = await data.exerciseMap()
    const plans = new Map((await db.plans.toArray()).map((p) => [p.id, p]))
    const live = toContractSession((await db.sessions.get(s.id))!, await data.sessionEntries(s.id), names, plans, who)
    expectValid(validSession, live)
    expect([live.schema, live.status]).toEqual(['trener.session/3', 'active'])
    await data.deleteSession(s.id)
    const del = toContractSession((await db.sessions.get(s.id))!, await data.sessionEntries(s.id), names, plans, who)
    expectValid(validSession, del)
    expect(del.status).toBe('deleted')
    expect(fromContractSession(del, { planId: null, dayId: null }).session.deletedAt).toBe(del.updated_at)
    const { status: _s, ...v1 } = { ...live, schema: 'trener.session/1' as const }
    expect(fromContractSession(v1, { planId: null, dayId: null }).session.deletedAt).toBeNull()
    for (const f of ['example-session.json', 'example-import.json']) expectValid(validSession, schema(f))
  })

  it('pominięta seria: przechodzi schemat, wraca po synchronizacji na swoim miejscu; v2 bez pola = zwykłe serie (S7, S8)', async () => {
    const plan = await planAB()
    const s = await data.startSession(plan, plan.days[0].id)
    const [e] = await data.sessionEntries(s.id)
    await data.setSlot(e.id, 0, { reps: 5, kg: 100 })
    await data.setSlot(e.id, 1, 'skip')
    await data.setSlot(e.id, 2, { reps: 4, kg: 100 })
    const who = { userId: '00000000-0000-4000-8000-000000000001', deviceId: '00000000-0000-4000-8000-000000000002' }
    const plans = new Map((await db.plans.toArray()).map((p) => [p.id, p]))
    const doc = toContractSession((await db.sessions.get(s.id))!, await data.sessionEntries(s.id), await data.exerciseMap(), plans, who)
    expectValid(validSession, doc)
    const back = fromContractSession(doc, { planId: null, dayId: null }).entries.find((x) => x.exerciseId === e.exerciseId)!
    expect(back.sets.map((x) => [x.reps, x.kg, x.skipped ?? false])).toEqual([[5, 100, false], [null, null, true], [4, 100, false]])
    // schemat pilnuje, że pominięta seria nie ma wyniku
    const bad = structuredClone(doc)
    const ex = bad.exercises.find((x) => x.sets.some((y) => y.skipped))!
    ex.sets.find((y) => y.skipped)!.reps = 3
    expect(validSession(bad)).toBe(false)
    const { status: _st, ...rest } = doc
    const v2 = { ...rest, status: 'active' as const, schema: 'trener.session/2' as const, exercises: [{ ...doc.exercises[0], sets: [{ order: 0, reps: 5, kg: 100 }] }] }
    expect(fromContractSession(v2, { planId: null, dayId: null }).entries[0].sets[0].skipped).toBeUndefined()
  })
})
