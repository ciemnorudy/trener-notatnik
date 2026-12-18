import { describe, expect, it } from 'vitest'
import { db, useDatabase } from './db'
import * as data from './data'
import { fmtSets } from './logic'
import { AccountMismatch, pendingCount, syncNow, type Pulled, type Remote } from './sync'
import type { ContractExerciseDoc, ContractProgram, ContractSession } from './contract'

/** Serwer w pamięci zachowujący się jak tabele *_revisions: tylko dopisywanie, klucz (user, id, rev). */
class MemoryServer {
  sessions: { user: string; doc: ContractSession; at: string }[] = []
  programs: { user: string; doc: ContractProgram; at: string }[] = []
  exercises: { user: string; doc: ContractExerciseDoc; at: string }[] = []
  clock = 0
  tick() { return new Date(Date.UTC(2026, 11, 18, 12, 0, 0, ++this.clock * 1000)).toISOString() }
  remote(user: string | null): Remote {
    const srv = this
    return {
      async userId() { return user },
      async insertSessions(docs) {
        const conflicts: string[] = []
        for (const d of docs) {
          if (d.user_id !== user) throw new Error('RLS: obcy user_id')
          if (srv.sessions.some((r) => r.user === user && r.doc.id === d.id && r.doc.rev === d.rev)) conflicts.push(d.id)
          else srv.sessions.push({ user: user!, doc: structuredClone(d), at: srv.tick() })
        }
        return conflicts
      },
      async latestSession(id) {
        const all = srv.sessions.filter((r) => r.user === user && r.doc.id === id).sort((a, b) => b.doc.rev - a.doc.rev)
        return all[0] ? structuredClone(all[0].doc) : null
      },
      async pullSessions(since) {
        const mine = srv.sessions.filter((r) => r.user === user)
        const latest = new Map<string, (typeof mine)[number]>()
        for (const r of mine) if (!latest.has(r.doc.id) || latest.get(r.doc.id)!.doc.rev < r.doc.rev) latest.set(r.doc.id, r)
        return [...latest.values()].filter((r) => !since || r.at > since).sort((a, b) => a.at.localeCompare(b.at))
          .map((r): Pulled<ContractSession> => ({ doc: structuredClone(r.doc), received_at: r.at }))
      },
      async insertPrograms(docs) {
        const conflicts: string[] = []
        for (const d of docs) {
          if (srv.programs.some((r) => r.user === user && r.doc.id === d.id && r.doc.rev === d.rev)) conflicts.push(`${d.id}#${d.rev}`)
          else srv.programs.push({ user: user!, doc: structuredClone(d), at: srv.tick() })
        }
        return conflicts
      },
      async insertExercises(docs) {
        const conflicts: string[] = []
        for (const d of docs) {
          if (srv.exercises.some((r) => r.user === user && r.doc.id === d.id && r.doc.rev === d.rev)) conflicts.push(d.id)
          else srv.exercises.push({ user: user!, doc: structuredClone(d), at: srv.tick() })
        }
        return conflicts
      },
      async latestExercise(id) {
        const all = srv.exercises.filter((r) => r.user === user && r.doc.id === id).sort((a, b) => b.doc.rev - a.doc.rev)
        return all[0] ? structuredClone(all[0].doc) : null
      },
      async pullExercises(since) {
        const latest = new Map<string, (typeof srv.exercises)[number]>()
        for (const r of srv.exercises.filter((x) => x.user === user)) if (!latest.has(r.doc.id) || latest.get(r.doc.id)!.doc.rev < r.doc.rev) latest.set(r.doc.id, r)
        return [...latest.values()].filter((r) => !since || r.at > since).sort((a, b) => a.at.localeCompare(b.at))
          .map((r) => ({ doc: structuredClone(r.doc), received_at: r.at }))
      },
      async programRevisions(id) { return srv.programs.filter((r) => r.user === user && r.doc.id === id).map((r) => structuredClone(r.doc)) },
      async pullPrograms(since) {
        return srv.programs.filter((r) => r.user === user && (!since || r.at > since)).sort((a, b) => a.at.localeCompare(b.at))
          .map((r) => ({ doc: structuredClone(r.doc), received_at: r.at }))
      },
    }
  }
}

let n = 0
/** Dwa „urządzenia” = dwie osobne bazy IndexedDB. */
function devices() {
  const names = [`phone${n}`, `desk${n++}`]
  return {
    phone: () => useDatabase(names[0]),
    desk: () => useDatabase(names[1]),
  }
}

async function planAB() {
  const dl = await data.ensureExercise('Martwy ciąg')
  const sq = await data.ensureExercise('Przysiad')
  return data.savePlan('FBW', [
    { ...data.newDay('A'), items: [{ exerciseId: dl.id, sets: 3, reps: '4–8' }] },
    { ...data.newDay('B'), items: [{ exerciseId: sq.id }] },
  ])
}

describe('synchronizacja', () => {
  it('telefon wysyła, komputer pobiera: plan, sesja, wariant, notatka, zdarzenia', async () => {
    const srv = new MemoryServer()
    const d = devices()
    d.phone()
    const plan = await planAB()
    const s = await data.startSession(plan, plan.days[0].id)
    const [e] = await data.sessionEntries(s.id)
    await data.updateEntry(e.id, { sets: [{ reps: 5, kg: 107 }, { reps: 4, kg: 107 }], variant: 'Pas', note: 'dobrze', events: ['Deload'] })
    await data.finishSession(s.id)
    expect(await pendingCount()).toBe(0)                    // bez konta nic nie „czeka”
    const r1 = await syncNow(srv.remote('u1'))
    expect(r1.pushed).toBe(1)
    expect(await pendingCount()).toBe(0)

    d.desk()
    const r2 = await syncNow(srv.remote('u1'))
    expect(r2.pulled).toBe(1)
    const p = (await data.currentPlan())!
    expect(p.days.map((x) => x.name)).toEqual(['A', 'B'])
    const got = await db.sessions.get(s.id)
    expect(got!.planId).toBe(p.id)
    expect(got!.dayId).toBe(p.days[0].id)
    const [ge] = await data.sessionEntries(s.id)
    expect(fmtSets(ge.sets)).toBe('5/4 × 107')
    expect([ge.variant, ge.note, ge.events]).toEqual(['Pas', 'dobrze', ['Deload']])
    expect(data.nextDayId(p, await data.lastSession())).toBe(p.days[1].id)
  })

  it('poprawka na komputerze wraca na telefon jako nowa rewizja; serwer trzyma obie', async () => {
    const srv = new MemoryServer()
    const d = devices()
    d.phone()
    const plan = await planAB()
    const s = await data.startSession(plan, plan.days[0].id)
    const [e] = await data.sessionEntries(s.id)
    await data.updateEntry(e.id, { sets: [{ reps: 5, kg: 100 }] })
    await data.finishSession(s.id)
    await syncNow(srv.remote('u1'))

    d.desk()
    await syncNow(srv.remote('u1'))
    const [de] = await data.sessionEntries(s.id)
    await data.updateEntry(de.id, { sets: [{ reps: 6, kg: 100 }] })
    expect(await pendingCount()).toBe(1)
    await syncNow(srv.remote('u1'))

    d.phone()
    const r = await syncNow(srv.remote('u1'))
    expect(r.pulled).toBe(1)
    const [pe] = await data.sessionEntries(s.id)
    expect(fmtSets(pe.sets)).toBe('6 × 100')
    expect(srv.sessions.filter((x) => x.doc.id === s.id).length).toBeGreaterThanOrEqual(2)
  })

  it('konflikt: oba urządzenia zmieniły offline → wygrywa wyższy rev, przegrana wersja zostaje na serwerze', async () => {
    const srv = new MemoryServer()
    const d = devices()
    d.phone()
    const plan = await planAB()
    const s = await data.startSession(plan, plan.days[0].id)
    const [e] = await data.sessionEntries(s.id)
    await data.updateEntry(e.id, { sets: [{ reps: 5, kg: 100 }] })
    await data.finishSession(s.id)
    await syncNow(srv.remote('u1'))
    d.desk()
    await syncNow(srv.remote('u1'))

    const [de] = await data.sessionEntries(s.id)
    await data.updateEntry(de.id, { note: 'z komputera' })       // rev N+1 na komputerze
    d.phone()
    const [pe] = await data.sessionEntries(s.id)
    await data.updateEntry(pe.id, { note: 'z telefonu' })         // rev N+1 na telefonie
    await syncNow(srv.remote('u1'))                               // telefon pierwszy
    d.desk()
    const r = await syncNow(srv.remote('u1'))                     // komputer: konflikt → rev N+2
    expect(r.conflicts).toBe(1)
    d.phone()
    await syncNow(srv.remote('u1'))
    const [final] = await data.sessionEntries(s.id)
    expect(final.note).toBe('z komputera')
    const notes = srv.sessions.filter((x) => x.doc.id === s.id).map((x) => x.doc.exercises[0].note)
    expect(notes).toContain('z telefonu')                          // nic nie zginęło
    const changes = await db.changes.toArray()
    d.desk()
    expect((await db.changes.toArray()).some((c) => c.reason?.startsWith('konflikt'))).toBe(true)
    expect(changes).toBeDefined()
  })

  it('zmiana planu na komputerze trafia na telefon jako nowa wersja', async () => {
    const srv = new MemoryServer()
    const d = devices()
    d.phone()
    const plan = await planAB()
    await syncNow(srv.remote('u1'))
    d.desk()
    await syncNow(srv.remote('u1'))
    const cur = (await data.currentPlan())!
    await data.savePlan(cur.name, cur.days.slice(0, 1), 'tylko A')
    await syncNow(srv.remote('u1'))
    d.phone()
    await syncNow(srv.remote('u1'))
    const p = (await data.currentPlan())!
    expect(p.days.map((x) => x.name)).toEqual(['A'])
    expect(p.lineageId).toBe(plan.lineageId)
    expect((await data.planHistory()).length).toBe(2)
  })

  it('izolacja kont: dane innego konta nie trafiają na to urządzenie ani na odwrót', async () => {
    const srv = new MemoryServer()
    const d = devices()
    d.phone()
    await planAB()
    await syncNow(srv.remote('u1'))
    await expect(syncNow(srv.remote('u2'))).rejects.toBeInstanceOf(AccountMismatch)
    d.desk()
    const r = await syncNow(srv.remote('u2'))
    expect(r.pulled + r.programs).toBe(0)
    expect(await data.currentPlan()).toBeUndefined()
  })

  it('ta sama historia zaimportowana na dwóch urządzeniach nie daje konfliktów', async () => {
    const srv = new MemoryServer()
    const d = devices()
    const dump = async () => {
      const plan = await planAB()
      const s = await data.startSession(plan, plan.days[0].id)
      const [e] = await data.sessionEntries(s.id)
      await data.updateEntry(e.id, { sets: [{ reps: 5, kg: 100 }] })
      await data.finishSession(s.id)
      return data.exportAll()
    }
    d.phone()
    const file = await dump()
    await syncNow(srv.remote('u1'))
    d.desk()
    await data.importAll(JSON.parse(JSON.stringify(file)))
    const r = await syncNow(srv.remote('u1'))
    expect(r).toMatchObject({ conflicts: 0 })
    expect(await pendingCount()).toBe(0)
    expect((await db.changes.toArray()).filter((c) => c.reason?.startsWith('konflikt'))).toHaveLength(0)
  })

  it('ustawienia ćwiczenia z komputera trafiają na telefon; świeży import nie nadpisuje ich', async () => {
    const srv = new MemoryServer()
    const d = devices()
    d.desk()
    const ex = await data.ensureExercise('Podciąganie')
    await syncNow(srv.remote('u1'))
    await data.saveExercise(ex.id, { name: 'Podciąganie', mode: 'assist', defaultVariant: null, note: 'pełny zwis' })
    await syncNow(srv.remote('u1'))

    d.phone()
    await data.ensureExercise('Podciąganie')                       // np. z importu: rev 1, domyślne ustawienia
    const r = await syncNow(srv.remote('u1'))
    expect(r.conflicts).toBe(0)
    const got = (await db.exercises.get(ex.id))!
    expect([got.mode, got.note, got.rev]).toEqual(['assist', 'pełny zwis', 2])
    expect(await pendingCount()).toBe(0)
  })

  it('zmiana ćwiczenia na obu urządzeniach offline: wygrywa wysłana później, przegrana zostaje na serwerze', async () => {
    const srv = new MemoryServer()
    const d = devices()
    d.desk()
    const ex = await data.ensureExercise('Wiosłowanie')
    await syncNow(srv.remote('u1'))
    d.phone()
    await syncNow(srv.remote('u1'))
    await data.saveExercise(ex.id, { name: 'Wiosłowanie', mode: 'weight', defaultVariant: 'Hantla', note: null })
    d.desk()
    await data.saveExercise(ex.id, { name: 'Wiosłowanie', mode: 'weight', defaultVariant: 'Sztanga', note: null })
    await syncNow(srv.remote('u1'))
    d.phone()
    const r = await syncNow(srv.remote('u1'))
    expect(r.conflicts).toBe(1)
    d.desk()
    await syncNow(srv.remote('u1'))
    expect((await db.exercises.get(ex.id))!.defaultVariant).toBe('Hantla')
    expect(srv.exercises.map((x) => x.doc.default_variant)).toContain('Sztanga')
  })

  it('aktywacja innego planu na komputerze zmienia aktywny plan na telefonie', async () => {
    const srv = new MemoryServer()
    const d = devices()
    d.desk()
    const sq = await data.ensureExercise('Przysiad')
    await data.savePlan('Masa', [{ ...data.newDay('A'), items: [{ exerciseId: sq.id, load: '100' }] }], undefined, null)
    const cut = await data.savePlan('Cięcie', [{ ...data.newDay('A'), items: [] }, { ...data.newDay('B'), items: [] }], undefined, null)
    await syncNow(srv.remote('u1'))
    d.phone()
    await syncNow(srv.remote('u1'))
    expect((await data.currentPlan())!.name).toBe('Masa')
    expect((await data.currentPlan())!.days[0].items[0].load).toBe('100')
    d.desk()
    await data.activatePlan(cut.lineageId!)
    await syncNow(srv.remote('u1'))
    d.phone()
    await syncNow(srv.remote('u1'))
    expect((await data.currentPlan())!.name).toBe('Cięcie')
    expect((await data.latestPlans()).length).toBe(2)
  })

  it('usunięta sesja nie jest wysyłana i nie wraca z serwera', async () => {
    const srv = new MemoryServer()
    const d = devices()
    d.phone()
    const plan = await planAB()
    const s = await data.startSession(plan, plan.days[0].id)
    await syncNow(srv.remote('u1'))
    await data.deleteSession(s.id)
    expect(await pendingCount()).toBe(0)
    await syncNow(srv.remote('u1'))
    expect((await db.sessions.get(s.id))!.deletedAt).toBeTruthy()
  })
})
