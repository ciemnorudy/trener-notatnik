import { beforeEach, describe, expect, it } from 'vitest'
import { useDatabase } from './db'
import * as data from './data'
import { checkSet, fmtSets, parseNum } from './logic'

let n = 0
beforeEach(() => { useDatabase(`t${n++}`) })

async function planAB() {
  const sq = await data.ensureExercise('Przysiad')
  const dl = await data.ensureExercise('Martwy ciąg')
  const a = { ...data.newDay('Dzień A'), items: [{ exerciseId: dl.id, sets: 3, reps: '4–8' }] }
  const b = { ...data.newDay('Dzień B'), items: [{ exerciseId: sq.id }] }
  return data.savePlan('FBW', [a, b])
}

describe('logika', () => {
  it('formatuje serie jak w notatniku', () => {
    expect(fmtSets([{ reps: 5, kg: 107 }, { reps: 4, kg: 107 }, { reps: 4, kg: 107 }])).toBe('5/4/4 × 107')
    expect(fmtSets([{ reps: 6, kg: null }, { reps: 6, kg: null }])).toBe('6/6 powt.')
    expect(fmtSets([{ reps: 4, kg: 28 }, { reps: 6, kg: 26 }])).toBe('4×28, 6×26')
    expect(fmtSets([{ reps: 8, kg: 17.5 }])).toBe('8 × 17,5')
  })
  it('czyta przecinek dziesiętny', () => {
    expect(parseNum('17,5')).toBe(17.5)
    expect(parseNum('')).toBeNull()
    expect(parseNum('abc')).toBeNull()
  })
  it('sygnalizuje skok ponad ×1,3 i zgaduje literówkę', () => {
    const prev = [{ reps: 11, kg: 16 }, { reps: 10, kg: 16 }]
    const c = checkSet({ reps: 11, kg: 160 }, 1, prev)
    expect(c.suspect).toBe(true)
    expect(c.suggestion).toBe(16)
    expect(checkSet({ reps: 11, kg: 20 }, 1, prev).suspect).toBe(false)     // 1,25× — w normie
    expect(checkSet({ reps: 60, kg: 16 }, 0, prev).suspect).toBe(true)
    expect(checkSet({ reps: 8, kg: 100 }, 0, null).suspect).toBe(false)     // brak odniesienia
  })
})

describe('plan', () => {
  it('zmiana planu tworzy nową wersję, stara zostaje', async () => {
    const v1 = await planAB()
    const v2 = await data.savePlan('FBW', v1.days.slice(0, 1), 'tylko A')
    expect(v2.version).toBe(2)
    const hist = await data.planHistory()
    expect(hist).toHaveLength(2)
    expect(hist.find((p) => p.id === v1.id)!.supersededAt).not.toBeNull()
    expect((await data.currentPlan())!.id).toBe(v2.id)
  })
})

describe('sesja', () => {
  it('start: data sama, ćwiczenia z planu, wariant zostaje do zmiany, poprzednio działa', async () => {
    const plan = await planAB()
    const a = plan.days[0]
    const s1 = await data.startSession(plan, a.id)
    expect(s1.startedAt).not.toBeNull()
    const [e1] = await data.sessionEntries(s1.id)
    await data.updateEntry(e1.id, { sets: [{ reps: 5, kg: 107 }, { reps: 4, kg: 107 }, { reps: null, kg: null }], variant: 'Pas' })
    await data.finishSession(s1.id)
    await new Promise((r) => setTimeout(r, 2))

    expect(data.nextDayId(plan, await data.lastSession())).toBe(plan.days[1].id)
    const s2 = await data.startSession(plan, a.id)
    const [e2] = await data.sessionEntries(s2.id)
    expect(e2.variant).toBe('Pas')
    const prev = await data.previousEntry(e2.exerciseId, s2.sortKey)
    expect(fmtSets(prev!.sets)).toBe('5/4 × 107')                           // pusty wiersz na końcu odcięty
  })

  it('podejrzana seria trafia do skrzynki, decyzja zostaje w historii zmian', async () => {
    const plan = await planAB()
    const s1 = await data.startSession(plan, plan.days[0].id)
    const [e1] = await data.sessionEntries(s1.id)
    await data.updateEntry(e1.id, { sets: [{ reps: 10, kg: 16 }] })
    await data.finishSession(s1.id)
    await new Promise((r) => setTimeout(r, 2))
    const s2 = await data.startSession(plan, plan.days[0].id)
    const [e2] = await data.sessionEntries(s2.id)
    const saved = await data.updateEntry(e2.id, { sets: [{ reps: 11, kg: 160 }] })
    expect(saved.sets[0].flag).toBe('suspect')                              // zapisane mimo sygnału
    expect(await data.inbox()).toHaveLength(1)
    await data.resolveSuspect(e2.id, 0, 16, false)
    expect(await data.inbox()).toHaveLength(0)
    const { db } = await import('./db')
    const changes = await db.changes.where('entityId').equals(e2.id).toArray()
    expect(changes).toHaveLength(1)
    expect(changes[0].reason).toBe('literówka, poprawione')
  })

  it('poprawka zakończonej sesji zapisuje się w historii zmian, w trakcie sesji nie', async () => {
    const plan = await planAB()
    const s = await data.startSession(plan, plan.days[0].id)
    const [e] = await data.sessionEntries(s.id)
    const { db } = await import('./db')
    await data.updateEntry(e.id, { sets: [{ reps: 5, kg: 100 }] })
    expect(await db.changes.where('entityId').equals(e.id).count()).toBe(0)
    await data.finishSession(s.id)
    await data.updateEntry(e.id, { sets: [{ reps: 6, kg: 100 }] })
    expect(await db.changes.where('entityId').equals(e.id).count()).toBe(1)
  })
})

describe('eksport i import', () => {
  it('eksport → czysta baza → import odtwarza wszystko', async () => {
    const plan = await planAB()
    const s = await data.startSession(plan, plan.days[0].id)
    const [e] = await data.sessionEntries(s.id)
    await data.updateEntry(e.id, { sets: [{ reps: 5, kg: 100 }], note: 'ok' })
    const dump = JSON.parse(JSON.stringify(await data.exportAll()))
    useDatabase(`t${n++}`)
    const counts = await data.importAll(dump)
    expect(counts.sessions).toBe(1)
    const [back] = await data.sessionEntries(s.id)
    expect(back.note).toBe('ok')
    expect((await data.currentPlan())!.id).toBe(plan.id)
    const csv = await data.exportCsv()
    expect(csv.split('\n')).toHaveLength(2)
  })
  it('odrzuca obcy plik', async () => {
    await expect(data.importAll({ foo: 1 })).rejects.toThrow()
  })
})
