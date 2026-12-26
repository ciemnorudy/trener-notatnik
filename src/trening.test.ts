import { beforeEach, describe, expect, it } from 'vitest'
import { db, useDatabase } from './db'
import * as data from './data'
import { AUTO_CLOSE_H, dayShort, incomplete, slotCount, watermark } from './logic'
import { toContractSession } from './contract'

let n = 0
beforeEach(() => { useDatabase(`tr${n++}`) })

describe('znak wodny (T1)', () => {
  const prev = [{ reps: 5, kg: 107 }, { reps: 4, kg: 107 }, { reps: 4, kg: 107 }]
  it('powtórzenia z tej samej serii ostatniej sesji, ciężar z planu', () => {
    expect(watermark('weight', { sets: 3, reps: '4–8', load: '110' }, prev, 1)).toEqual({ reps: 4, kg: 110 })
  })
  it('bez ciężaru w planie — ciężar z ostatniej sesji', () => {
    expect(watermark('weight', { sets: 3, reps: '4–8' }, prev, 0)).toEqual({ reps: 5, kg: 107 })
  })
  it('seria ponad ostatnią sesję — jak ostatnia zrobiona', () => {
    expect(watermark('weight', { sets: 4, load: '110' }, prev, 3)).toEqual({ reps: 4, kg: 110 })
  })
  it('bez historii — dół przedziału z planu', () => {
    expect(watermark('weight', { sets: 3, reps: '6–12', load: '60' }, null, 0)).toEqual({ reps: 6, kg: 60 })
  })
  it('bez historii i bez przedziału — brak znaku wodnego (wpis ręczny)', () => {
    expect(watermark('weight', { sets: 3, load: '60' }, null, 0)).toBeNull()
  })
  it('guma: z planu, inaczej ostatnia użyta w ostatniej sesji (T12)', () => {
    const bands = [{ reps: 6, kg: null, assist: 'czarna' }, { reps: 6, kg: null, assist: 'czarna' }, { reps: 5, kg: null, assist: 'fioletowa' }]
    expect(watermark('assist', { sets: 3 }, bands, 0)).toEqual({ reps: 6, kg: null, assist: 'fioletowa' })
    expect(watermark('assist', { sets: 3, load: 'czerwona' }, bands, 0)?.assist).toBe('czerwona')
  })
  it('liczba „62,5 kg” w planie jest ciężarem', () => {
    expect(watermark('weight', { reps: '8', load: '62,5 kg' }, null, 0)).toEqual({ reps: 8, kg: 62.5 })
  })
})

describe('kratki i niepełne (T11, T17)', () => {
  it('kratek tyle, ile w planie; bez planu jak ostatnio; nigdy mniej niż wpisano', () => {
    expect(slotCount(3, 5, [])).toBe(3)
    expect(slotCount(null, 4, [])).toBe(4)
    expect(slotCount(3, 3, [{ reps: 1, kg: 1 }, { reps: 1, kg: 1 }, { reps: 1, kg: 1 }, { reps: 1, kg: 1 }])).toBe(4)
    expect(slotCount(null, 0, [])).toBe(1)
  })
  it('niepełne: mniej serii niż w planie; pominięte serie i ćwiczenia się nie liczą', () => {
    const two = [{ reps: 15, kg: null }, { reps: 14, kg: null }]
    expect(incomplete({ sets: two, events: [] }, 3)).toEqual({ done: 2, expected: 3 })
    expect(incomplete({ sets: [...two, { reps: null, kg: null, skipped: true }], events: [] }, 3)).toBeNull()
    expect(incomplete({ sets: [], events: ['Skip'] }, 3)).toBeNull()
    expect(incomplete({ sets: [], events: [] }, 3)).toBeNull()        // nic nie zrobione = nie „niepełne”, tylko puste
    expect(incomplete({ sets: two, events: [] }, null)).toBeNull()
  })
  it('krótka nazwa dnia', () => {
    expect(dayShort('Dzień B')).toBe('B')
    expect(dayShort('Push')).toBe('Push')
  })
})

async function planA() {
  const dl = await data.ensureExercise('Martwy ciąg')
  const day = { ...data.newDay('Dzień A'), items: [{ exerciseId: dl.id, sets: 3, reps: '4–8', load: '110' }] }
  return data.savePlan('FBW', [day])
}

describe('zapis kratką (T15, T17)', () => {
  it('stuknięcie zapisuje serię, pominięcie zostaje w danych i w kontrakcie /3', async () => {
    const plan = await planA()
    const s = await data.startSession(plan, plan.days[0].id)
    const [e] = await data.sessionEntries(s.id)
    await data.setSlot(e.id, 0, { reps: 5, kg: 110 })
    await data.setSlot(e.id, 1, { reps: 4, kg: 110 })
    await data.setSlot(e.id, 2, 'skip')
    const saved = (await db.entries.get(e.id))!
    expect(saved.sets.length).toBe(3)
    expect(saved.sets[2].skipped).toBe(true)
    expect(incomplete(saved, 3)).toBeNull()
    const doc = toContractSession((await db.sessions.get(s.id))!, [saved], new Map(), new Map(), { user_id: 'u', device_id: 'd' } as never)
    expect(doc.exercises[0].sets.map((x) => [x.order, x.reps, x.kg, x.skipped ?? false])).toEqual([[0, 5, 110, false], [1, 4, 110, false], [2, null, null, true]])
    expect(doc.exercises[0].status).toBe('done')
  })
  it('wyczyszczenie ostatniej kratki skraca serie; „Cofnij” dostaje poprzedni stan', async () => {
    const plan = await planA()
    const s = await data.startSession(plan, plan.days[0].id)
    const [e] = await data.sessionEntries(s.id)
    await data.setSlot(e.id, 0, { reps: 5, kg: 110 })
    const before = await data.setSlot(e.id, 0, null)
    expect(before).toEqual([expect.objectContaining({ reps: 5, kg: 110 })])
    expect((await db.entries.get(e.id))!.sets).toEqual([])
  })
  it('niepełne ćwiczenia sesji liczone względem planu', async () => {
    const plan = await planA()
    const s = await data.startSession(plan, plan.days[0].id)
    const [e] = await data.sessionEntries(s.id)
    await data.setSlot(e.id, 0, { reps: 5, kg: 110 })
    const inc = await data.incompleteOf(s.id)
    expect(inc.map((x) => [x.name, x.done, x.expected])).toEqual([['Martwy ciąg', 1, 3]])
  })
})

describe('sesja zamyka się sama (P8)', () => {
  it('po 4 h bez wpisu: koniec = ostatni wpis; pusta sesja znika ze śladem', async () => {
    const plan = await planA()
    const s = await data.startSession(plan, plan.days[0].id)
    const [e] = await data.sessionEntries(s.id)
    await data.setSlot(e.id, 0, { reps: 5, kg: 110 })
    const last = (await db.sessions.get(s.id))!.updatedAt
    const t = new Date(last).getTime()
    expect(await data.closeOpenSessions(t + (AUTO_CLOSE_H - 1) * 3600_000)).toBe(0)
    expect(await data.closeOpenSessions(t + (AUTO_CLOSE_H + 1) * 3600_000)).toBe(1)
    expect((await db.sessions.get(s.id))!.endedAt).toBe(last)

    const empty = await data.startSession(plan, plan.days[0].id)
    await data.closeOpenSessions(Date.now() + (AUTO_CLOSE_H + 1) * 3600_000)
    expect((await db.sessions.get(empty.id))!.deletedAt).toBeTruthy()
    expect((await db.changes.toArray()).some((c) => c.entityId === empty.id && c.reason?.includes('automatycznie'))).toBe(true)
  })
  it('start nowej sesji zamyka poprzednią otwartą', async () => {
    const plan = await planA()
    const a = await data.startSession(plan, plan.days[0].id)
    const [e] = await data.sessionEntries(a.id)
    await data.setSlot(e.id, 0, { reps: 5, kg: 110 })
    const b = await data.startSession(plan, plan.days[0].id)
    expect((await db.sessions.get(a.id))!.endedAt).toBeTruthy()
    expect((await data.openSession())?.id).toBe(b.id)
    expect((await data.previousSameDay((await db.sessions.get(b.id))!))?.id).toBe(a.id)
  })
})
