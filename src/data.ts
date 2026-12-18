import { db, type Change, type Entry, type Exercise, type Plan, type PlanDay, type Session, type SetRow } from './db'
import { applyChecks, doneSets, now, slug, uid } from './logic'
import { toContractPrograms, toContractSession, type ContractExport, type Identity } from './contract'

/** Operacje na danych. Jedyne miejsce zapisu do bazy. */

export function device(): Change['device'] {
  return typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches ? 'telefon' : 'komputer'
}

// ---------- ćwiczenia ----------

export async function ensureExercise(name: string): Promise<Exercise> {
  const clean = name.trim().replace(/\s+/g, ' ')
  const all = await db.exercises.toArray()
  const found = all.find((e) => e.name.toLowerCase() === clean.toLowerCase())
  if (found) return found
  const base = slug(clean) || 'cwiczenie'
  const id = all.some((e) => e.id === base) ? `${base}_${uid().slice(0, 6)}` : base
  const ex: Exercise = { id, name: clean, createdAt: now(), updatedAt: now() }
  await db.exercises.add(ex)
  return ex
}

export async function exerciseMap(): Promise<Map<string, Exercise>> {
  return new Map((await db.exercises.toArray()).map((e) => [e.id, e]))
}

// ---------- plan ----------

export async function currentPlan(): Promise<Plan | undefined> {
  const plans = await db.plans.toArray()
  return plans.filter((p) => p.supersededAt === null).sort((a, b) => b.version - a.version)[0]
}

export async function planHistory(): Promise<Plan[]> {
  return (await db.plans.toArray()).sort((a, b) => b.version - a.version)
}

/** Zapis planu = nowa wersja. Poprzednia zostaje (supersededAt). */
export async function savePlan(name: string, days: PlanDay[], reason?: string): Promise<Plan> {
  return db.transaction('rw', db.plans, db.changes, async () => {
    const prev = await currentPlan()
    const ts = now()
    const plan: Plan = {
      id: uid(),
      name: name.trim() || 'Mój plan',
      version: (prev?.version ?? 0) + 1,
      days,
      createdAt: ts,
      supersededAt: null,
      reason,
      lineageId: prev ? (prev.lineageId ?? prev.id) : undefined,
    }
    if (!plan.lineageId) plan.lineageId = plan.id
    if (prev) await db.plans.update(prev.id, { supersededAt: ts })
    await db.plans.add(plan)
    await db.changes.add({ at: ts, entity: 'plan', entityId: plan.id, before: prev?.id ?? null, after: plan.version, device: device(), reason })
    return plan
  })
}

export function newDay(name: string): PlanDay {
  return { id: uid(), name, items: [] }
}

// ---------- sesje ----------

export async function openSession(): Promise<Session | undefined> {
  const all = await db.sessions.toArray()
  return all.filter((s) => !s.deletedAt && s.source === 'app' && !s.endedAt).sort((a, b) => b.sortKey - a.sortKey)[0]
}

export async function sessionsDesc(): Promise<Session[]> {
  return (await db.sessions.orderBy('sortKey').reverse().toArray()).filter((s) => !s.deletedAt)
}

export async function lastSession(): Promise<Session | undefined> {
  return (await sessionsDesc())[0]
}

/** Następny dzień planu po ostatniej sesji (tylko podświetlenie — wybór należy do użytkownika). */
export function nextDayId(plan: Plan, last: Session | undefined): string | null {
  if (!plan.days.length) return null
  if (!last) return plan.days[0].id
  const i = plan.days.findIndex((d) => d.id === last.dayId || d.name === last.dayName)
  return i < 0 ? plan.days[0].id : plan.days[(i + 1) % plan.days.length].id
}

/** Ostatnie wykonanie ćwiczenia przed daną sesją (z jakimikolwiek seriami). */
export async function previousEntry(exerciseId: string, beforeSortKey: number): Promise<Entry | undefined> {
  const list = await db.entries
    .where('[exerciseId+sortKey]')
    .between([exerciseId, -Infinity], [exerciseId, beforeSortKey], true, false)
    .reverse()
    .toArray()
  return list.find((e) => !e.deletedAt && doneSets(e.sets).length > 0)
}

export async function startSession(plan: Plan | undefined, dayId: string | null): Promise<Session> {
  const day = plan?.days.find((d) => d.id === dayId)
  const ts = now()
  const session: Session = {
    id: uid(),
    planId: plan?.id ?? null,
    dayId: day?.id ?? null,
    dayName: day?.name ?? 'Pusta sesja',
    startedAt: ts,
    endedAt: null,
    sortKey: Date.now(),
    source: 'app',
    datePrecision: 'exact',
    rev: 1,
    updatedAt: ts,
  }
  const names = await exerciseMap()
  const entries: Entry[] = []
  for (const [i, item] of (day?.items ?? []).entries()) {
    const prev = await previousEntry(item.exerciseId, session.sortKey)
    entries.push(newEntry(session, item.exerciseId, names.get(item.exerciseId)?.name, i, prev?.variant ?? null))   // wariant zostaje do zmiany
  }
  await db.transaction('rw', db.sessions, db.entries, async () => {
    await db.sessions.add(session)
    await db.entries.bulkAdd(entries)
  })
  return session
}

function newEntry(s: Session, exerciseId: string, name: string | undefined, order: number, variant: string | null): Entry {
  return { id: uid(), sessionId: s.id, exerciseId, nameSnapshot: name, order, sortKey: s.sortKey, variant, events: [], note: '', sets: [], updatedAt: now() }
}

/** K4: każda zmiana sesji lub jej ćwiczeń = nowa rewizja. Wołać wewnątrz transakcji z db.sessions. */
async function touchSession(id: string, patch: Partial<Session> = {}): Promise<void> {
  const s = await db.sessions.get(id)
  if (!s) return
  await db.sessions.update(id, { ...patch, rev: (s.rev ?? 1) + 1, updatedAt: now() })
}

export async function sessionEntries(sessionId: string): Promise<Entry[]> {
  return (await db.entries.where('sessionId').equals(sessionId).toArray()).filter((e) => !e.deletedAt).sort((a, b) => a.order - b.order)
}

export async function addExerciseToSession(sessionId: string, name: string): Promise<Entry> {
  const s = await db.sessions.get(sessionId)
  if (!s) throw new Error('Brak sesji')
  const ex = await ensureExercise(name)
  const entries = await sessionEntries(sessionId)
  const prev = await previousEntry(ex.id, s.sortKey)
  const e = newEntry(s, ex.id, ex.name, entries.length, prev?.variant ?? null)
  await db.transaction('rw', db.entries, db.sessions, async () => {
    await db.entries.add(e)
    await touchSession(sessionId)
  })
  return e
}

export async function finishSession(id: string): Promise<void> {
  await db.transaction('rw', db.sessions, () => touchSession(id, { endedAt: now() }))
}

export async function reopenSession(id: string): Promise<void> {
  await db.transaction('rw', db.sessions, () => touchSession(id, { endedAt: null }))
}

/** Notatka do całej sesji (K10). W zakończonej sesji = poprawka z wpisem w historii zmian. */
export async function setSessionNote(id: string, note: string): Promise<void> {
  await db.transaction('rw', db.sessions, db.changes, async () => {
    const s = await db.sessions.get(id)
    if (!s || (s.note ?? '') === note) return
    await touchSession(id, { note })
    if (s.endedAt) await db.changes.add({ at: now(), entity: 'session', entityId: id, before: { note: s.note ?? '' }, after: { note }, device: device() })
  })
}

/** Czy ćwiczenie ma już zapisane wyniki (serie albo zapis tekstem). */
export function hasData(e: Entry): boolean {
  return e.mode === 'text' ? !!e.text?.trim() : doneSets(e.sets).length > 0
}

/**
 * Zamiana ćwiczenia w trakcie (K11). Bez wyników: to samo miejsce dostaje nowe ćwiczenie.
 * Z wynikami: zrobione serie zostają przy starym ćwiczeniu, zamiennik wchodzi tuż za nim
 * (wyniki nigdy nie przechodzą na inne ćwiczenie). Zwraca ćwiczenie, które teraz notujemy.
 */
export async function swapExercise(entryId: string, name: string): Promise<Entry> {
  const e = await db.entries.get(entryId)
  if (!e) throw new Error('Brak ćwiczenia')
  const ex = await ensureExercise(name)
  if (ex.id === e.exerciseId) return e
  const from = e.swappedFrom ?? e.nameSnapshot ?? (await db.exercises.get(e.exerciseId))?.name ?? e.exerciseId
  const prev = await previousEntry(ex.id, e.sortKey)
  if (!hasData(e)) {
    return updateEntry(entryId, { exerciseId: ex.id, nameSnapshot: ex.name, swappedFrom: from, variant: prev?.variant ?? null })
  }
  const s = await db.sessions.get(e.sessionId)
  if (!s) throw new Error('Brak sesji')
  const fresh = { ...newEntry(s, ex.id, ex.name, e.order + 1, prev?.variant ?? null), swappedFrom: e.nameSnapshot ?? from }
  await db.transaction('rw', db.entries, db.sessions, async () => {
    const later = (await sessionEntries(e.sessionId)).filter((x) => x.order > e.order)
    for (const x of later) await db.entries.update(x.id, { order: x.order + 1, updatedAt: now() })
    await db.entries.add(fresh)
    await touchSession(e.sessionId)
  })
  return fresh
}

/** Usunięcie = miękkie (deletedAt) + wpis w historii zmian. */
export async function deleteSession(id: string): Promise<void> {
  const ts = now()
  await db.transaction('rw', db.sessions, db.changes, async () => {
    await touchSession(id, { deletedAt: ts })
    await db.changes.add({ at: ts, entity: 'session', entityId: id, before: 'aktywna', after: 'usunięta', device: device() })
  })
}

export async function restoreSession(id: string): Promise<void> {
  const ts = now()
  await db.transaction('rw', db.sessions, db.changes, async () => {
    await touchSession(id, { deletedAt: null })
    await db.changes.add({ at: ts, entity: 'session', entityId: id, before: 'usunięta', after: 'przywrócona', device: device() })
  })
}

// ---------- zapis serii i furtki ----------

type EntryPatch = Partial<Pick<Entry, 'sets' | 'variant' | 'events' | 'note' | 'mode' | 'text' | 'setup' | 'exerciseId' | 'nameSnapshot' | 'swappedFrom'>>

/**
 * Zapis zmian ćwiczenia. Serie przechodzą przez sygnały jakości (podejrzane = flaga, nie blokada).
 * W trwającej sesji to zwykłe notowanie. W zakończonej = poprawka → wpis w historii zmian.
 */
export async function updateEntry(id: string, patch: EntryPatch, reason?: string): Promise<Entry> {
  return db.transaction('rw', db.entries, db.sessions, db.changes, async () => {
    const e = await db.entries.get(id)
    if (!e) throw new Error('Brak ćwiczenia')
    const next: Entry = { ...e, ...patch, updatedAt: now() }
    if (patch.sets) {
      const prev = await previousEntry(next.exerciseId, e.sortKey)
      next.sets = applyChecks(trimSets(patch.sets), prev?.sets ?? null)
    }
    await db.entries.put(next)
    await touchSession(e.sessionId)
    const s = await db.sessions.get(e.sessionId)
    if (s?.endedAt || reason) {
      const before: Record<string, unknown> = {}
      const after: Record<string, unknown> = {}
      for (const k of Object.keys(patch) as (keyof EntryPatch)[]) {
        before[k] = e[k]
        after[k] = next[k]
      }
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        await db.changes.add({ at: now(), entity: 'entry', entityId: id, before, after, device: device(), reason })
      }
    }
    return next
  })
}

/** Puste wiersze na końcu nie są seriami. */
function trimSets(sets: SetRow[]): SetRow[] {
  const out = [...sets]
  while (out.length && out[out.length - 1].reps === null && out[out.length - 1].kg === null) out.pop()
  return out
}

/** Skrzynka: decyzja o podejrzanej serii. */
export async function resolveSuspect(entryId: string, idx: number, kg: number | null, confirm: boolean): Promise<void> {
  const e = await db.entries.get(entryId)
  if (!e) return
  const sets = e.sets.map((s, i) => (i !== idx ? s : confirm ? { ...s, flag: 'confirmed' as const, reason: undefined } : { ...s, kg, flag: null }))
  await updateEntry(entryId, { sets }, confirm ? 'tak było naprawdę' : 'literówka, poprawione')
}

export async function inbox(): Promise<{ entry: Entry; session: Session; idx: number }[]> {
  const out: { entry: Entry; session: Session; idx: number }[] = []
  const entries = (await db.entries.toArray()).filter((e) => !e.deletedAt && e.mode !== 'text' && e.sets.some((s) => s.flag === 'suspect'))
  for (const entry of entries) {
    const session = await db.sessions.get(entry.sessionId)
    if (!session || session.deletedAt) continue
    entry.sets.forEach((s, idx) => s.flag === 'suspect' && out.push({ entry, session, idx }))
  }
  return out.sort((a, b) => b.session.sortKey - a.session.sortKey)
}

// ---------- ustawienia ----------

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const s = await db.settings.get(key)
  return s === undefined ? fallback : (s.value as T)
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await db.settings.put({ key, value })
}

// ---------- eksport / import ----------

export const FORMAT = 'trener-notatnik'

export interface Dump {
  format: typeof FORMAT
  version: 1
  exportedAt: string
  data: {
    exercises: Exercise[]
    plans: Plan[]
    sessions: Session[]
    entries: Entry[]
    changes: Change[]
  }
}

export async function exportAll(): Promise<Dump> {
  return {
    format: FORMAT,
    version: 1,
    exportedAt: now(),
    data: {
      exercises: await db.exercises.toArray(),
      plans: await db.plans.toArray(),
      sessions: await db.sessions.toArray(),
      entries: await db.entries.toArray(),
      changes: await db.changes.toArray(),
    },
  }
}

/** Import scala po id (nowsze updatedAt wygrywa). Służy do przywracania kopii i do importu historii. */
export async function importAll(raw: unknown): Promise<{ sessions: number; entries: number; exercises: number; plans: number }> {
  const dump = raw as Dump
  if (!dump || dump.format !== FORMAT || !dump.data) throw new Error('To nie jest plik eksportu notatnika.')
  const d = dump.data
  const counts = { sessions: 0, entries: 0, exercises: 0, plans: 0 }
  await db.transaction('rw', [db.exercises, db.plans, db.sessions, db.entries, db.changes], async () => {
    for (const ex of d.exercises ?? []) {
      const cur = await db.exercises.get(ex.id)
      if (!cur || cur.updatedAt < ex.updatedAt) { await db.exercises.put(ex); counts.exercises++ }
    }
    const incomingPlans = d.plans ?? []
    for (const p of incomingPlans) {
      if (!(await db.plans.get(p.id))) { await db.plans.add(p); counts.plans++ }
    }
    if (incomingPlans.length) await keepOneCurrentPlan()
    for (const s of d.sessions ?? []) {
      const cur = await db.sessions.get(s.id)
      if (!cur || cur.updatedAt < s.updatedAt) { await db.sessions.put(s); counts.sessions++ }
    }
    for (const e of d.entries ?? []) {
      const cur = await db.entries.get(e.id)
      if (!cur || cur.updatedAt < e.updatedAt) { await db.entries.put(e); counts.entries++ }
    }
    for (const c of d.changes ?? []) {
      const { id: _drop, ...rest } = c
      await db.changes.add(rest)
    }
  })
  return counts
}

/** Po imporcie może być kilka „bieżących” planów: zostaje najnowszy, reszta superseded. */
async function keepOneCurrentPlan() {
  const cur = (await db.plans.toArray()).filter((p) => p.supersededAt === null).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  let version = Math.max(0, ...(await db.plans.toArray()).map((p) => p.version))
  for (const [i, p] of cur.entries()) {
    if (i === 0) {
      if (cur.length > 1) await db.plans.update(p.id, { version: ++version })
    } else {
      await db.plans.update(p.id, { supersededAt: now() })
    }
  }
}

/** Tożsamość do kontraktu: użytkownik (do czasu kont = „local”) i stałe id tego urządzenia. */
export async function identity(): Promise<Identity> {
  let deviceId = await getSetting<string | null>('deviceId', null)
  if (!deviceId) {
    deviceId = uid()
    await setSetting('deviceId', deviceId)
  }
  return { userId: await getSetting('userId', 'local'), deviceId }
}

/** Eksport w formacie wymiany (kontrakty trener.session/1 i trener.program/1). Bez usuniętych. */
export async function exportContract(): Promise<ContractExport> {
  const who = await identity()
  const names = await exerciseMap()
  const plans = await db.plans.toArray()
  const planMap = new Map(plans.map((p) => [p.id, p]))
  const sessions = (await db.sessions.orderBy('sortKey').toArray()).filter((s) => !s.deletedAt)
  const entries = (await db.entries.toArray()).filter((e) => !e.deletedAt)
  const bySession = new Map<string, Entry[]>()
  for (const e of entries) bySession.set(e.sessionId, [...(bySession.get(e.sessionId) ?? []), e])
  return {
    format: 'trener.export/1',
    exported_at: now(),
    programs: toContractPrograms(plans, names, who),
    sessions: sessions.map((s) => toContractSession(s, bySession.get(s.id) ?? [], names, planMap, who)),
  }
}

export async function exportCsv(): Promise<string> {
  const ex = await exerciseMap()
  const sessions = new Map((await db.sessions.toArray()).filter((s) => !s.deletedAt).map((s) => [s.id, s]))
  const entries = (await db.entries.toArray()).filter((e) => !e.deletedAt && sessions.has(e.sessionId))
  entries.sort((a, b) => a.sortKey - b.sortKey || a.order - b.order)
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const rows = [['data', 'dzien', 'zrodlo', 'cwiczenie', 'wariant', 'seria', 'powt', 'kg', 'flaga', 'zdarzenia', 'notatka'].join(';')]
  for (const e of entries) {
    const s = sessions.get(e.sessionId)!
    const date = s.startedAt?.slice(0, 10) ?? s.dateNote ?? ''
    const sets = e.sets.length ? e.sets : [{ reps: null, kg: null } as SetRow]
    sets.forEach((set, i) =>
      rows.push([date, s.dayName, s.source, ex.get(e.exerciseId)?.name ?? e.exerciseId, e.variant, i + 1, set.reps, set.kg, set.flag, e.events.join(', '), i === 0 ? e.note : ''].map(q).join(';')),
    )
  }
  return rows.join('\n')
}

export async function wipeAll(): Promise<void> {
  await db.transaction('rw', [db.exercises, db.plans, db.sessions, db.entries, db.changes, db.settings], async () => {
    await Promise.all([db.exercises.clear(), db.plans.clear(), db.sessions.clear(), db.entries.clear(), db.changes.clear(), db.settings.clear()])
  })
}
