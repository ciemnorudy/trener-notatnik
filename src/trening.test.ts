import { beforeEach, describe, expect, it } from 'vitest'
import { db, useDatabase } from './db'
import * as data from './data'
import { AUTO_CLOSE_H, BREAK_DAYS, dayShort, daysBetween, doneSets, fmtSetLong, fmtSets, hasSetData, incomplete, ladderOf, progressionTarget, rungReached, slotCount, watermark, workingKg } from './logic'
import { toContractSession } from './contract'

let n = 0
beforeEach(() => { useDatabase(`tr${n++}`) })

describe('znak wodny (T1)', () => {
  const prev = [{ reps: 5, kg: 107 }, { reps: 4, kg: 107 }, { reps: 4, kg: 107 }]
  it('bez reguły w planie (brak przedziału) — powtórzenia z tej samej serii ostatniej sesji, ciężar z planu', () => {
    expect(watermark('weight', { sets: 3, load: '110' }, prev, 1)).toEqual({ reps: 4, kg: 110 })
  })
  it('z regułą w planie (buglog #2) — cel z progresji, nie ostatni wynik', () => {
    // 5/4/4 × 107 przy 3 × 4–8: +1 powtórzenie w najsłabszej serii → 5, 5, 4 na tym samym ciężarze (ciężar z historii, nie z pola planu)
    expect(watermark('weight', { sets: 3, reps: '4–8', load: '110' }, prev, 1)).toEqual({ reps: 5, kg: 107 })
    expect(watermark('weight', { sets: 3, reps: '4–8' }, prev, 0)).toEqual({ reps: 5, kg: 107 })
    expect(watermark('weight', { sets: 3, reps: '4–8' }, prev, 2)).toEqual({ reps: 4, kg: 107 })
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
  it('guma: ostatnia użyta w ostatniej sesji, bez historii — z planu (T12, usterka 8)', () => {
    const bands = [{ reps: 6, kg: null, assist: 'czarna' }, { reps: 6, kg: null, assist: 'czarna' }, { reps: 5, kg: null, assist: 'fioletowa' }]
    expect(watermark('assist', { sets: 3 }, bands, 0)).toEqual({ reps: 6, kg: null, assist: 'fioletowa' })
    expect(watermark('assist', { sets: 3, load: 'czerwona' }, bands, 0)?.assist).toBe('fioletowa')
    expect(watermark('assist', { sets: 3, reps: '6', load: 'czerwona' }, null, 0)?.assist).toBe('czerwona')
  })
  it('liczba „62,5 kg” w planie jest ciężarem', () => {
    expect(watermark('weight', { reps: '8', load: '62,5 kg' }, null, 0)).toEqual({ reps: 8, kg: 62.5 })
  })
})

describe('progresja z planu (PROG-001, buglog #2 i #6)', () => {
  const lat = { sets: 3, reps: '6–12', stepKg: 2.5 }
  const six = [{ reps: 6, kg: 40 }, { reps: 6, kg: 40 }, { reps: 6, kg: 40 }]
  it('drabinka: zapisane szczeble albo co jedno powtórzenie w przedziale', () => {
    expect(ladderOf({ sets: 3, reps: '6–8' })).toEqual([{ sets: 3, reps: 6 }, { sets: 3, reps: 7 }, { sets: 3, reps: 8 }])
    expect(ladderOf({ sets: 3, reps: '6–12', ladder: ['3x6', '3x8', '3×10'] }).map((x) => x.reps)).toEqual([6, 8, 10])
    expect(ladderOf({ reps: '6–12' })).toEqual([])                 // bez liczby serii nie ma reguły
    expect(ladderOf({ sets: 3, reps: 'do upadku' })).toEqual([])
  })
  it('ciężar roboczy i szczebel: liczą się serie na ciężarze z największą liczbą serii', () => {
    const mixed = [{ reps: 9, kg: 60 }, { reps: 6, kg: 62 }, { reps: 7, kg: 62 }]
    expect(workingKg(mixed)).toBe(62)
    expect(rungReached(ladderOf({ sets: 2, reps: '6–8' }), mixed)).toBe(1)   // 2 serie na 62: 6 i 7 → 2×6
  })
  it('przykład Pawła: ostatnio 6/6/6 × 40 przy 3 × 6–12 → dziś 7 × 40, nie 6', () => {
    expect(progressionTarget('weight', lat, six)).toMatchObject({ reps: 7, kg: 40, status: 'hold' })
    expect(watermark('weight', lat, six, 0)).toEqual({ reps: 7, kg: 40 })
  })
  it('góra drabinki → +skok i powrót na pierwszy szczebel', () => {
    const top = [{ reps: 12, kg: 40 }, { reps: 12, kg: 40 }, { reps: 12, kg: 40 }]
    expect(progressionTarget('weight', lat, top)).toMatchObject({ reps: 6, kg: 42.5, status: 'progress' })
  })
  it('góra drabinki bez skoku w planie → zostaje, z informacją', () => {
    const top = [{ reps: 12, kg: 40 }, { reps: 12, kg: 40 }, { reps: 12, kg: 40 }]
    expect(progressionTarget('weight', { sets: 3, reps: '6–12' }, top)).toMatchObject({ reps: 12, kg: 40, status: 'top' })
  })
  it('seria poniżej góry dostaje +1 (12/12/10 przy 3 × 6–12 → 12, 12, 11, ten sam ciężar)', () => {
    const almost = [{ reps: 12, kg: 40 }, { reps: 12, kg: 40 }, { reps: 10, kg: 40 }]
    expect(progressionTarget('weight', lat, almost)).toMatchObject({ perSet: [12, 12, 11], kg: 40, status: 'hold' })
  })
  it('pierwszy raz: pierwszy szczebel i ciężar z planu', () => {
    expect(progressionTarget('weight', { ...lat, load: '40' }, null)).toMatchObject({ reps: 6, kg: 40, status: 'start' })
  })
  it('guma: szczeble po powtórzeniach, guma jak ostatnio', () => {
    const bands = [{ reps: 6, kg: null, assist: 'czerwona' }, { reps: 6, kg: null, assist: 'czerwona' }, { reps: 6, kg: null, assist: 'czerwona' }]
    expect(watermark('assist', { sets: 3, reps: '5–8' }, bands, 0)).toEqual({ reps: 7, kg: null, assist: 'czerwona' })
  })
  it('ostatnio seria po serii (buglog #3)', () => {
    expect(six.map(fmtSetLong)).toEqual(['6 × 40 kg', '6 × 40 kg', '6 × 40 kg'])
    expect(fmtSetLong({ reps: 8, kg: null, assist: 'czerwona guma' })).toBe('8 · czerwona guma')
    expect(fmtSetLong({ reps: 12, kg: null })).toBe('12 powt.')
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

describe('buglog 26.12: koniec sesji, przywrócenie z planu, rozdzielenie ćwiczenia', () => {
  it('#1 zapis sesji kończy ją; porzucenie usuwa ze śladem i da się cofnąć', async () => {
    const plan = await planA()
    const s = await data.startSession(plan, plan.days[0].id)
    const [e] = await data.sessionEntries(s.id)
    await data.setSlot(e.id, 0, { reps: 5, kg: 110 })
    await data.finishSession(s.id)
    expect(await data.openSession()).toBeUndefined()
    const t = await data.startSession(plan, plan.days[0].id)
    await data.deleteSession(t.id)
    expect((await db.sessions.get(t.id))!.deletedAt).toBeTruthy()
    await data.restoreSession(t.id)
    expect((await db.sessions.get(t.id))!.deletedAt).toBeNull()
  })
  it('#5 przywrócenie ćwiczenia z planu po zamianie (bez wyników: to samo miejsce, bez „zamiast”)', async () => {
    const plan = await planA()
    const s = await data.startSession(plan, plan.days[0].id)
    const [e] = await data.sessionEntries(s.id)
    const swapped = await data.swapExercise(e.id, 'Hip thrust')
    expect(swapped.swappedFrom).toBe('Martwy ciąg')
    const back = await data.swapExercise(swapped.id, swapped.swappedFrom!)
    expect(back.id).toBe(e.id)
    expect(back.nameSnapshot).toBe('Martwy ciąg')
    expect(back.swappedFrom).toBeNull()
  })
  it('#5 przywrócenie po zrobionych seriach zamiennika: wyniki zostają, plan wraca jako osobny wpis', async () => {
    const plan = await planA()
    const s = await data.startSession(plan, plan.days[0].id)
    const [e] = await data.sessionEntries(s.id)
    const swapped = await data.swapExercise(e.id, 'Hip thrust')
    await data.setSlot(swapped.id, 0, { reps: 10, kg: 80 })
    const back = await data.swapExercise(swapped.id, 'Martwy ciąg')
    expect(back.id).not.toBe(swapped.id)
    expect(back.swappedFrom).toBeNull()
    expect((await db.entries.get(swapped.id))!.sets[0]).toMatchObject({ reps: 10, kg: 80 })
  })
  it('#4 wariant przechodzi do innego ćwiczenia razem z wariantem; rewizja sesji rośnie, ślad w historii zmian', async () => {
    const lat = await data.ensureExercise('Ściąganie drążka')
    const day = { ...data.newDay('Dzień A'), items: [{ exerciseId: lat.id, sets: 3, reps: '6–12' }] }
    const plan = await data.savePlan('FBW', [day])
    const a = await data.startSession(plan, day.id)
    const [ea] = await data.sessionEntries(a.id)
    await data.setSlot(ea.id, 0, { reps: 8, kg: 60 })
    await data.finishSession(a.id)
    const b = await data.startSession(plan, day.id)
    const [eb] = await data.sessionEntries(b.id)
    await data.updateEntry(eb.id, { variant: 'Czerwona guma', sets: [{ reps: 6, kg: null }] })
    await data.finishSession(b.id)
    const rev = (await db.sessions.get(b.id))!.rev!
    const r = await data.moveVariantToExercise(lat.id, ['czerwona guma'], 'Podciąganie z gumą')
    expect(r.moved).toBe(1)
    const moved = (await db.entries.get(eb.id))!
    expect(moved).toMatchObject({ exerciseId: r.to.id, nameSnapshot: 'Podciąganie z gumą', variant: 'Czerwona guma' })
    expect((await db.sessions.get(b.id))!.rev).toBe(rev + 1)
    expect((await db.changes.toArray()).some((c) => c.entityId === eb.id && c.reason?.includes('rozdzielenie'))).toBe(true)
    // następna sesja: ściąganie drążka bez gumy, „ostatnio” = 8 × 60
    const c = await data.startSession(plan, day.id)
    const [ec] = await data.sessionEntries(c.id)
    expect(ec.variant).toBeNull()
    expect((await data.previousEntry(lat.id, c.sortKey))!.sets[0]).toMatchObject({ reps: 8, kg: 60 })
  })
})

describe('usterki z researchu planów (P0) i deload/przerwa (P1)', () => {
  const lat = { sets: 3, reps: '6–8', stepKg: 5 }
  it('1: odciążenie — góra drabinki zmniejsza pomoc maszyny, nie zwiększa', () => {
    const top = [{ reps: 8, kg: 40 }, { reps: 8, kg: 40 }, { reps: 8, kg: 40 }]
    expect(progressionTarget('weight', lat, top, { counterweight: true })).toMatchObject({ reps: 6, kg: 35, status: 'progress' })
    expect(progressionTarget('weight', lat, top, { counterweight: true })!.why).toContain('−5 kg odciążenia')
    expect(progressionTarget('weight', lat, [{ reps: 8, kg: 3 }, { reps: 8, kg: 3 }, { reps: 8, kg: 3 }], { counterweight: true })!.kg).toBe(0)
    expect(watermark('weight', lat, top, 0, { counterweight: true })).toEqual({ reps: 6, kg: 35 })
    expect(progressionTarget('weight', lat, top)!.kg).toBe(45)            // zwykły ciężar bez zmian
  })
  it('1: odciążenie — przy remisie ciężarem roboczym jest mniejsza pomoc', () => {
    expect(workingKg([{ reps: 8, kg: 40 }, { reps: 8, kg: 35 }], true)).toBe(35)
    expect(workingKg([{ reps: 8, kg: 40 }, { reps: 8, kg: 35 }])).toBe(40)
  })
  it('3: seria tylko na czas jest zrobiona i ma opis', () => {
    const plank = [{ reps: null, kg: null, durationS: 45 }, { reps: null, kg: null, durationS: 40 }]
    expect(doneSets(plank)).toHaveLength(2)
    expect(hasSetData(plank[0])).toBe(true)
    expect(fmtSets(plank)).toBe('45 s, 40 s')
    expect(fmtSetLong({ reps: null, kg: 10, durationS: 30 })).toBe('30 s × 10')
    expect(doneSets([{ reps: null, kg: null, durationS: 0 }])).toHaveLength(0)
  })
  it('4: seria oznaczona jako literówka nie zalicza szczebla', () => {
    const sets = [{ reps: 8, kg: 40 }, { reps: 8, kg: 40 }, { reps: 80, kg: 40, flag: 'suspect' as const }]
    expect(rungReached(ladderOf(lat), sets)).toBe(0)
  })
  it('5: szczeble liczone po kolei — niezaliczony zatrzymuje', () => {
    const odd = ladderOf({ sets: 3, reps: '6–12', ladder: ['3x10', '2x6'] })
    expect(rungReached(odd, [{ reps: 7, kg: 40 }, { reps: 7, kg: 40 }, { reps: 7, kg: 40 }])).toBe(0)
  })
  it('7: skok opisowy — na górze cel przypomina krok z planu', () => {
    const top = [{ reps: 8, kg: null, assist: 'czerwona' }, { reps: 8, kg: null, assist: 'czerwona' }, { reps: 8, kg: null, assist: 'czerwona' }]
    const t = progressionTarget('assist', { sets: 3, reps: '6–8', stepText: 'lżejsza guma' }, top)
    expect(t).toMatchObject({ status: 'top', reps: 8 })
    expect(t!.why).toContain('następny krok z planu: lżejsza guma')
  })
  it('9: szczebel z większą liczbą serii niż w planie dostaje tyle kratek', () => {
    const plan = { sets: 3, reps: '8', ladder: ['3x8', '4x8'] }
    const t = progressionTarget('weight', plan, [{ reps: 8, kg: 50 }, { reps: 8, kg: 50 }, { reps: 8, kg: 50 }])
    expect(t).toMatchObject({ sets: 4, reps: 8, status: 'hold' })
    expect(slotCount(3, 3, [], t!.sets)).toBe(4)
  })
  it('P1: przerwa dłuższa niż BREAK_DAYS — bez wzrostu, ostatni zaliczony szczebel', () => {
    const top = [{ reps: 8, kg: 40 }, { reps: 8, kg: 40 }, { reps: 8, kg: 40 }]
    expect(progressionTarget('weight', lat, top, { daysSince: BREAK_DAYS + 9 })).toMatchObject({ status: 'break', reps: 8, kg: 40 })
    expect(progressionTarget('weight', lat, top, { daysSince: BREAK_DAYS })).toMatchObject({ status: 'progress' })
    expect(progressionTarget('weight', lat, top, { daysSince: null })).toMatchObject({ status: 'progress' })   // import bez daty
    expect(daysBetween('2026-12-01T10:00:00Z', '2026-12-26T09:00:00Z')).toBe(24)
    expect(daysBetween(null, '2026-12-26T09:00:00Z')).toBeNull()
  })
})

describe('podstawa celu (P1 deload, usterka 6)', () => {
  async function setup() {
    const ex = await data.ensureExercise('Wyciskanie')
    const day = { ...data.newDay('Dzień A'), items: [{ exerciseId: ex.id, sets: 3, reps: '6–8', stepKg: 2.5 }] }
    const plan = await data.savePlan('FBW', [day])
    return { ex, plan, dayId: plan.days[0].id }
  }
  async function session(plan: Awaited<ReturnType<typeof setup>>['plan'], dayId: string, sets: { reps: number; kg: number }[], patch: Record<string, unknown> = {}) {
    const s = await data.startSession(plan, dayId)
    const e = (await data.sessionEntries(s.id))[0]
    await data.updateEntry(e.id, { sets, ...patch })
    await data.finishSession(s.id)
    return { s, e }
  }
  it('sesja z „Deload” i wpis tekstem nie są podstawą celu; „poprzednio” dalej je pokazuje', async () => {
    const { ex, plan, dayId } = await setup()
    await session(plan, dayId, [{ reps: 8, kg: 60 }, { reps: 8, kg: 60 }, { reps: 8, kg: 60 }])
    await session(plan, dayId, [{ reps: 5, kg: 40 }, { reps: 5, kg: 40 }], { events: ['Deload'] })
    await session(plan, dayId, [{ reps: 3, kg: 30 }], { mode: 'text', text: 'coś innego' })
    const now = await data.startSession(plan, dayId)
    const base = await data.targetBase(ex.id, now.sortKey)
    expect(base?.entry.sets[0]).toMatchObject({ reps: 8, kg: 60 })
    expect(base?.skipped).toEqual(['wpis tekstem', 'deload'])
    expect(data.skippedNote(base?.skipped)).toBe('pominięte: wpis tekstem, deload')
    expect((await data.previousEntry(ex.id, now.sortKey))?.mode).toBe('text')
    expect(progressionTarget('weight', plan.days[0].items[0], base!.entry.sets)).toMatchObject({ reps: 6, kg: 62.5, status: 'progress' })
  })
})

describe('usterka 2: wpis wyniku nie kasuje strony, czasu ani notatki serii', () => {
  it('setSlot zachowuje side, durationS i note', async () => {
    const ex = await data.ensureExercise('Wykroki')
    const plan = await data.savePlan('P', [{ ...data.newDay('A'), items: [{ exerciseId: ex.id, sets: 2 }] }])
    const s = await data.startSession(plan, plan.days[0].id)
    const e = (await data.sessionEntries(s.id))[0]
    await data.updateEntry(e.id, { sets: [{ reps: 10, kg: 20, side: 'L', note: 'kolano ok' }, { reps: null, kg: null, durationS: 40, side: 'R' }] })
    await data.setSlot(e.id, 0, { reps: 12, kg: 20 })
    await data.setSlot(e.id, 1, { reps: 8, kg: null })
    const sets = (await db.entries.get(e.id))!.sets
    expect(sets[0]).toMatchObject({ reps: 12, kg: 20, side: 'L', note: 'kolano ok' })
    expect(sets[1]).toMatchObject({ reps: 8, side: 'R', durationS: 40 })
    await data.setSlot(e.id, 0, null)
    expect((await db.entries.get(e.id))!.sets[0]).toMatchObject({ reps: null, side: 'L', note: 'kolano ok' })
  })
})
