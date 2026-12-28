import { db, type Entry, type Exercise, type Plan, type Session } from './db'
import {
  fromContractDays, fromContractDefault, fromContractExerciseDoc, fromContractMeasurementDoc, fromContractPhaseDoc, fromContractSession, toContractExerciseDoc,
  toContractMeasurementDoc, toContractPhaseDoc, toContractPrograms, toContractSession,
  type ContractExerciseDoc, type ContractMeasurementDoc, type ContractPhaseDoc, type ContractProgram, type ContractSession,
} from './contract'
import { exerciseMap, getSetting, identity, previousEntry, setSetting, device } from './data'
import { applyChecks, now, uid } from './logic'

/**
 * Synchronizacja (iteracja 2). Na zewnątrz wychodzą wyłącznie dokumenty kontraktu (K4):
 * cała sesja przy każdej zmianie, rev+1, serwer trzyma wszystkie rewizje.
 *
 * Reguły:
 * - wysyłamy sesje, których lokalny rev > ostatnio zsynchronizowany;
 * - konflikt (ten sam rev już na serwerze, z innego urządzenia): nasza wersja dostaje rev = max+1,
 *   wygrywa wyższy rev, wersja z drugiego urządzenia zostaje w historii serwera (K4);
 * - pobieramy najnowsze rewizje z innych urządzeń; lokalnie niezsynchronizowane zmiany mają pierwszeństwo;
 * - ostrzeżenia o podejrzanych wpisach liczy urządzenie przy odczycie (K13), decyzje „tak było” zostają lokalne;
 * - usunięcie sesji nie jest częścią kontraktu v1 → zostaje na tym urządzeniu (do decyzji).
 */

export interface Pulled<T> { doc: T; received_at: string }

export interface Remote {
  userId(): Promise<string | null>
  /** Zwraca id sesji, których (id, rev) już istniało na serwerze (konflikt). */
  insertSessions(docs: ContractSession[]): Promise<string[]>
  /** Najnowsza rewizja sesji na serwerze (do rozstrzygania konfliktu). */
  latestSession(id: string): Promise<ContractSession | null>
  /** Najnowsza rewizja każdej sesji, received_at > since, rosnąco. */
  pullSessions(since: string | null): Promise<Pulled<ContractSession>[]>
  /** Zwraca klucze „id#rev” rewizji programów, które już istniały na serwerze. */
  insertPrograms(docs: ContractProgram[]): Promise<string[]>
  /** Wszystkie rewizje programu na serwerze. */
  programRevisions(id: string): Promise<ContractProgram[]>
  /** Wszystkie rewizje programów, received_at > since, rosnąco. */
  pullPrograms(since: string | null): Promise<Pulled<ContractProgram>[]>
  /** Ćwiczenia (trener.exercise/1): jak sesje — zwraca id konfliktów. */
  insertExercises(docs: ContractExerciseDoc[]): Promise<string[]>
  latestExercise(id: string): Promise<ContractExerciseDoc | null>
  /** Najnowsza rewizja każdego ćwiczenia, received_at > since, rosnąco. */
  pullExercises(since: string | null): Promise<Pulled<ContractExerciseDoc>[]>
  /** Pomiary (trener.measurement/1): jak ćwiczenia — zwraca id konfliktów. */
  insertMeasurements(docs: ContractMeasurementDoc[]): Promise<string[]>
  latestMeasurement(id: string): Promise<ContractMeasurementDoc | null>
  pullMeasurements(since: string | null): Promise<Pulled<ContractMeasurementDoc>[]>
  /** Fazy (trener.phase/1): jak pomiary. */
  insertPhases(docs: ContractPhaseDoc[]): Promise<string[]>
  latestPhase(id: string): Promise<ContractPhaseDoc | null>
  pullPhases(since: string | null): Promise<Pulled<ContractPhaseDoc>[]>
  /** F2.2: wszystkie rewizje jednej fazy (oś czasu ram). */
  phaseRevisions(id: string): Promise<ContractPhaseDoc[]>
}

export interface SyncResult { pushed: number; pulled: number; conflicts: number; programs: number; exercises: number; measurements: number; phases: number }

const K = {
  owner: 'sync:user',
  cursorS: 'sync:cursorS',
  cursorP: 'sync:cursorP',
  cursorE: 'sync:cursorE',
  cursorM: 'sync:cursorM',
  cursorF: 'sync:cursorF',
  last: 'sync:last',
  s: (id: string) => `sync:s:${id}`,
  p: (id: string) => `sync:p:${id}`,
  e: (id: string) => `sync:e:${id}`,
  m: (id: string) => `sync:m:${id}`,
  f: (id: string) => `sync:f:${id}`,
}
const OVERLAP_MS = 2 * 60 * 1000            // zakładka kursora: transakcje mogą kończyć się nie po kolei

async function synced(key: string): Promise<number> {
  return getSetting<number>(key, 0)
}

function back(iso: string): string {
  return new Date(Date.parse(iso) - OVERLAP_MS).toISOString()
}

/** Czy wszystko z tego urządzenia jest na serwerze (licznik do statusu). */
export async function pendingCount(): Promise<number> {
  if (!(await getSetting<string | null>(K.owner, null))) return 0
  const map = new Map((await db.settings.where('key').startsWith('sync:').toArray()).map((r) => [r.key, r.value as number]))
  const done = (k: string) => map.get(k) ?? 0
  const sessions = (await db.sessions.toArray()).filter((s) => (s.rev ?? 1) > done(K.s(s.id))).length   // S1: usunięcie też się wysyła
  const exercises = (await db.exercises.toArray()).filter((e) => (e.rev ?? 1) > done(K.e(e.id))).length
  const measurements = (await db.measurements.toArray()).filter((m) => (m.rev ?? 1) > done(K.m(m.id))).length
  const phases = (await db.phases.toArray()).filter((p) => (p.rev ?? 1) > done(K.f(p.id))).length
  const versions = new Map<string, number>()
  for (const p of await db.plans.toArray()) versions.set(p.lineageId ?? p.id, (versions.get(p.lineageId ?? p.id) ?? 0) + 1)
  const plans = [...versions].filter(([id, n]) => n > done(K.p(id))).length
  return sessions + exercises + plans + measurements + phases
}

export class AccountMismatch extends Error {}

export async function syncNow(remote: Remote): Promise<SyncResult> {
  const userId = await remote.userId()
  if (!userId) throw new Error('Nie zalogowano')
  const owner = await getSetting<string | null>(K.owner, null)
  if (owner && owner !== userId) {
    throw new AccountMismatch('Dane na tym urządzeniu należą do innego konta. Zaloguj się tamtym kontem albo usuń dane w Ustawieniach.')
  }
  if (!owner) {
    await setSetting(K.owner, userId)
    await setSetting('userId', userId)                // tożsamość w dokumentach kontraktu
  }
  const res: SyncResult = { pushed: 0, pulled: 0, conflicts: 0, programs: 0, exercises: 0, measurements: 0, phases: 0 }
  await pushExercises(remote, res)
  await pushPrograms(remote, res)
  await pushSessions(remote, res)
  await pushMeasurements(remote, res)
  await pushPhases(remote, res)
  await pullExercises(remote, res)
  await pullMeasurements(remote, res)
  await pullPhases(remote, res)
  await pullPrograms(remote, res)
  await pullSessions(remote, res)
  await setSetting(K.last, now())
  return res
}

// ---------- wysyłka ----------

/** E6: przy konflikcie wyższy rev wygrywa; serwer z wyższym rev wygrywa z urządzeniem (np. świeży import). */
async function pushExercises(remote: Remote, res: SyncResult) {
  const who = await identity()
  const todo: ContractExerciseDoc[] = []
  for (const e of await db.exercises.toArray()) if ((e.rev ?? 1) > (await synced(K.e(e.id)))) todo.push(toContractExerciseDoc(e, who))
  if (!todo.length) return
  const conflicts = new Set(await remote.insertExercises(todo))
  for (const doc of todo) {
    let rev = doc.rev
    if (conflicts.has(doc.id)) {
      const server = await remote.latestExercise(doc.id)
      if (server && same(server, doc)) {
        rev = Math.max(server.rev, doc.rev)
        await db.exercises.update(doc.id, { rev })
      } else if (server && server.rev > doc.rev) {
        await putExercise(server)
        rev = server.rev
        res.exercises++
        await setSetting(K.e(doc.id), rev)
        continue
      } else {
        rev = (server?.rev ?? doc.rev) + 1
        await remote.insertExercises([{ ...doc, rev }])
        await db.exercises.update(doc.id, { rev })
        await db.changes.add({ at: now(), entity: 'exercise', entityId: doc.id, before: { rev: doc.rev }, after: { rev },
          device: device(), reason: 'konflikt synchronizacji: zachowano ustawienia z tego urządzenia, wersja z innego jest w historii serwera' })
        res.conflicts++
      }
    }
    await setSetting(K.e(doc.id), rev)
    res.exercises++
  }
}

async function putExercise(doc: ContractExerciseDoc) {
  await db.exercises.put(fromContractExerciseDoc(doc, await db.exercises.get(doc.id)))
}

async function pushPrograms(remote: Remote, res: SyncResult) {
  const who = await identity()
  const docs = toContractPrograms(await db.plans.toArray(), await exerciseMap(), who)
  const todo: ContractProgram[] = []
  for (const d of docs) if (d.rev > (await synced(K.p(d.id)))) todo.push(d)
  if (!todo.length) return
  const conflicts = new Set(await remote.insertPrograms(todo))
  for (const d of todo) {
    let rev = d.rev
    if (conflicts.has(`${d.id}#${d.rev}`)) {
      const revs = await remote.programRevisions(d.id)
      const twin = revs.find((x) => x.rev === d.rev)
      if (!twin || !same(twin, d)) {
        rev = Math.max(0, ...revs.map((x) => x.rev)) + 1
        await remote.insertPrograms([{ ...d, rev }])
        res.conflicts++
      }
    }
    if (rev > (await synced(K.p(d.id)))) await setSetting(K.p(d.id), rev)
    res.programs++
  }
}

async function pushSessions(remote: Remote, res: SyncResult) {
  const who = await identity()
  const names = await exerciseMap()
  const plans = new Map((await db.plans.toArray()).map((p) => [p.id, p]))
  const sessions = await db.sessions.toArray()                    // S1/S4: usunięte też (status deleted)
  const dirty: Session[] = []
  for (const s of sessions) if ((s.rev ?? 1) > (await synced(K.s(s.id)))) dirty.push(s)
  if (!dirty.length) return
  const entries = await db.entries.toArray()
  const by = new Map<string, Entry[]>()
  for (const e of entries) if (!e.deletedAt) by.set(e.sessionId, [...(by.get(e.sessionId) ?? []), e])

  for (let i = 0; i < dirty.length; i += 50) {
    const batch = dirty.slice(i, i + 50)
    const docs = batch.map((s) => toContractSession(s, by.get(s.id) ?? [], names, plans, who))
    const conflicts = new Set(await remote.insertSessions(docs))
    for (const doc of docs) {
      let rev = doc.rev
      if (conflicts.has(doc.id)) {
        const server = await remote.latestSession(doc.id)
        if (server && same(server, doc)) {
          // ta sama treść już jest (np. historia zaimportowana na dwóch urządzeniach) — to nie konflikt
          await db.sessions.update(doc.id, { rev: Math.max(server.rev, doc.rev) })
          await setSetting(K.s(doc.id), Math.max(server.rev, doc.rev))
          res.pushed++
          continue
        }
        // K4: wygrywa wyższy rev; wersja z innego urządzenia zostaje na serwerze
        rev = (server?.rev ?? doc.rev) + 1
        await remote.insertSessions([{ ...doc, rev }])
        await db.sessions.update(doc.id, { rev })
        await db.changes.add({ at: now(), entity: 'session', entityId: doc.id, before: { rev: doc.rev }, after: { rev },
          device: device(), reason: 'konflikt synchronizacji: zachowano wersję z tego urządzenia, wersja z innego jest w historii serwera' })
        res.conflicts++
      }
      await setSetting(K.s(doc.id), rev)
      res.pushed++
    }
  }
}

/** Ta sama treść dokumentu niezależnie od numeru rewizji, czasu zapisu i urządzenia. */
function same<T extends { rev: number; updated_at: string; device_id?: string }>(a: T, b: T): boolean {
  const strip = ({ rev: _r, updated_at: _u, device_id: _d, ...rest }: T) => rest
  return stable(strip(a)) === stable(strip(b))
}

function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]])) : x))
}

// ---------- pobieranie ----------

async function pullExercises(remote: Remote, res: SyncResult) {
  const since = await getSetting<string | null>(K.cursorE, null)
  const rows = await remote.pullExercises(since ? back(since) : null)
  let cursor = since
  for (const { doc, received_at } of rows) {
    if (!cursor || received_at > cursor) cursor = received_at
    const done = await synced(K.e(doc.id))
    if (doc.rev <= done) continue
    const local = await db.exercises.get(doc.id)
    if (local && (local.rev ?? 1) > done) continue                  // lokalne niewysłane zmiany mają pierwszeństwo
    await putExercise(doc)
    await setSetting(K.e(doc.id), doc.rev)
    res.exercises++
  }
  if (cursor) await setSetting(K.cursorE, cursor)
}

async function pullPrograms(remote: Remote, res: SyncResult) {
  const since = await getSetting<string | null>(K.cursorP, null)
  const rows = await remote.pullPrograms(since ? back(since) : null)
  let cursor = since
  for (const { doc, received_at } of rows) {
    if (!cursor || received_at > cursor) cursor = received_at
    if (doc.rev <= (await synced(K.p(doc.id)))) continue
    await applyProgram(doc)
    await setSetting(K.p(doc.id), doc.rev)
    res.programs++
  }
  if (cursor) await setSetting(K.cursorP, cursor)
}

async function applyProgram(doc: ContractProgram) {
  await ensureExercises(doc.days.flatMap((d) => d.exercises.flatMap((x) => [{ id: x.exercise_id, name: x.name }, ...(x.alternatives ?? []).map((a) => ({ id: a.exercise_id, name: a.name }))])))
  const all = await db.plans.toArray()
  const lineage = all.filter((p) => (p.lineageId ?? p.id) === doc.id).sort((a, b) => b.version - a.version)
  const days = fromContractDays(doc, (label) => lineage.flatMap((p) => p.days).find((d) => d.name === label)?.id ?? uid())
  // nowa wersja tego planu; inne plany zmieniają status własnymi rewizjami
  const plan: Plan = {
    id: uid(),
    lineageId: doc.id,
    name: doc.name,
    version: (lineage[0]?.version ?? 0) + 1,
    days,
    createdAt: doc.updated_at,
    supersededAt: null,
    reason: doc.note ?? undefined,
    description: doc.description ?? '',
    defaultRule: fromContractDefault(doc),
    status: doc.status,
  }
  await db.transaction('rw', db.plans, async () => {
    for (const p of lineage.filter((x) => x.supersededAt === null)) await db.plans.update(p.id, { supersededAt: doc.updated_at })
    await db.plans.add(plan)
  })
}

async function ensureExercises(list: { id: string | null; name: string }[]) {
  const have = await exerciseMap()
  for (const x of list) {
    const id = x.id ?? x.name
    if (!have.has(id)) {
      const ex: Exercise = { id, name: x.name, createdAt: now(), updatedAt: now(), mode: 'weight', rev: 1 }
      await db.exercises.put(ex)
      have.set(id, ex)
    }
  }
}

async function pullSessions(remote: Remote, res: SyncResult) {
  const since = await getSetting<string | null>(K.cursorS, null)
  const rows = await remote.pullSessions(since ? back(since) : null)
  let cursor = since
  const applied: string[] = []
  for (const { doc, received_at } of rows) {
    if (!cursor || received_at > cursor) cursor = received_at
    const done = await synced(K.s(doc.id))
    if (doc.rev <= done) continue
    const local = await db.sessions.get(doc.id)
    if (local && (local.rev ?? 1) > done) continue                  // lokalne niewysłane zmiany mają pierwszeństwo
    await applySession(doc, local)
    await setSetting(K.s(doc.id), doc.rev)
    applied.push(doc.id)
    res.pulled++
  }
  await recheck(applied)
  if (cursor) await setSetting(K.cursorS, cursor)
}

async function applySession(doc: ContractSession, local: Session | undefined) {
  await ensureExercises(doc.exercises.map((x) => ({ id: x.exercise_id, name: x.name })))
  const plans = await db.plans.toArray()
  const pid = doc.plan?.program_id
  const plan = pid
    ? plans.filter((p) => (p.lineageId ?? p.id) === pid).sort((a, b) => (a.supersededAt === null ? -1 : b.supersededAt === null ? 1 : b.version - a.version))[0]
    : undefined
  const dayId = plan?.days.find((d) => d.name === doc.plan?.day)?.id ?? local?.dayId ?? null
  const { session, entries } = fromContractSession(doc, { planId: plan?.id ?? local?.planId ?? null, dayId })
  const old = await db.entries.where('sessionId').equals(doc.id).toArray()
  // decyzje „tak było naprawdę” podjęte na tym urządzeniu zostają, jeśli wartości się nie zmieniły
  for (const e of entries) {
    const prev = old.find((o) => o.order === e.order && o.exerciseId === e.exerciseId)
    e.sets = e.sets.map((s, i) => {
      const p = prev?.sets[i]
      return p?.flag === 'confirmed' && p.reps === s.reps && p.kg === s.kg ? { ...s, flag: 'confirmed' as const } : s
    })
  }
  await db.transaction('rw', db.sessions, db.entries, async () => {
    await db.entries.bulkDelete(old.map((o) => o.id))
    await db.sessions.put(session)
    await db.entries.bulkAdd(entries)
  })
}

/** K13: ostrzeżenia liczy urządzenie przy odczycie — dla sesji z aplikacji, w kolejności treningów. */
async function recheck(sessionIds: string[]) {
  if (!sessionIds.length) return
  const sessions = (await db.sessions.bulkGet(sessionIds)).filter((s): s is Session => !!s && s.source === 'app')
  sessions.sort((a, b) => a.sortKey - b.sortKey)
  for (const s of sessions) {
    for (const e of await db.entries.where('sessionId').equals(s.id).toArray()) {
      const prev = await previousEntry(e.exerciseId, e.sortKey)
      const sets = applyChecks(e.sets, prev?.sets ?? null)
      if (JSON.stringify(sets) !== JSON.stringify(e.sets)) await db.entries.update(e.id, { sets })
    }
  }
}

export async function lastSync(): Promise<string | null> {
  return getSetting<string | null>(K.last, null)
}

/** T7: co leży na urządzeniu przed zalogowaniem. foreign = dane przypisane do konta, na które logowano się tu wcześniej. */
export async function localDataBeforeLogin(): Promise<{ sessions: number; foreign: boolean }> {
  const sessions = (await db.sessions.toArray()).filter((s) => !s.deletedAt).length
  return { sessions, foreign: !!(await getSetting<string | null>(K.owner, null)) }
}

/** Wylogowanie nie kasuje danych; właściciel zostaje, żeby nie wysłać ich na inne konto. */
export async function forgetOwnerIfEmpty(): Promise<void> {
  if ((await db.sessions.count()) === 0) {
    await db.settings.where('key').startsWith('sync:').delete()
    await setSetting('userId', 'local')
  }
}

// ---------- pomiary (trener.measurement/1, M3–M4) ----------

/** Jak ćwiczenia: wyższy rev wygrywa, serwer z wyższym rev wygrywa z urządzeniem; usunięcie to też rewizja. */
async function pushMeasurements(remote: Remote, res: SyncResult) {
  const who = await identity()
  const todo: ContractMeasurementDoc[] = []
  for (const m of await db.measurements.toArray()) if ((m.rev ?? 1) > (await synced(K.m(m.id)))) todo.push(toContractMeasurementDoc(m, who))
  if (!todo.length) return
  const conflicts = new Set(await remote.insertMeasurements(todo))
  for (const doc of todo) {
    let rev = doc.rev
    if (conflicts.has(doc.id)) {
      const server = await remote.latestMeasurement(doc.id)
      if (server && same(server, doc)) {
        rev = Math.max(server.rev, doc.rev)
        await db.measurements.update(doc.id, { rev })
      } else if (server && server.rev > doc.rev) {
        await db.measurements.put(fromContractMeasurementDoc(server, await db.measurements.get(doc.id)))
        await setSetting(K.m(doc.id), server.rev)
        res.measurements++
        continue
      } else {
        rev = (server?.rev ?? doc.rev) + 1
        await remote.insertMeasurements([{ ...doc, rev }])
        await db.measurements.update(doc.id, { rev })
        await db.changes.add({ at: now(), entity: 'measurement', entityId: doc.id, before: { rev: doc.rev }, after: { rev },
          device: device(), reason: 'konflikt synchronizacji: zachowano pomiar z tego urządzenia, wersja z innego jest w historii serwera' })
        res.conflicts++
      }
    }
    await setSetting(K.m(doc.id), rev)
    res.measurements++
  }
}

async function pullMeasurements(remote: Remote, res: SyncResult) {
  const since = await getSetting<string | null>(K.cursorM, null)
  const rows = await remote.pullMeasurements(since ? back(since) : null)
  let cursor = since
  for (const { doc, received_at } of rows) {
    if (!cursor || received_at > cursor) cursor = received_at
    const done = await synced(K.m(doc.id))
    if (doc.rev <= done) continue
    const local = await db.measurements.get(doc.id)
    if (local && (local.rev ?? 1) > done) continue                  // lokalne niewysłane zmiany mają pierwszeństwo
    await db.measurements.put(fromContractMeasurementDoc(doc, local))
    await setSetting(K.m(doc.id), doc.rev)
    res.measurements++
  }
  if (cursor) await setSetting(K.cursorM, cursor)
}

// ---------- fazy (trener.phase/1, F6) ----------

/** Jak pomiary. */
async function pushPhases(remote: Remote, res: SyncResult) {
  const who = await identity()
  const todo: ContractPhaseDoc[] = []
  for (const p of await db.phases.toArray()) if ((p.rev ?? 1) > (await synced(K.f(p.id)))) todo.push(toContractPhaseDoc(p, who))
  if (!todo.length) return
  const conflicts = new Set(await remote.insertPhases(todo))
  for (const doc of todo) {
    let rev = doc.rev
    if (conflicts.has(doc.id)) {
      const server = await remote.latestPhase(doc.id)
      if (server && same(server, doc)) {
        rev = Math.max(server.rev, doc.rev)
        await db.phases.update(doc.id, { rev })
      } else if (server && server.rev > doc.rev) {
        await db.phases.put(fromContractPhaseDoc(server, await db.phases.get(doc.id)))
        await setSetting(K.f(doc.id), server.rev)
        res.phases++
        continue
      } else {
        rev = (server?.rev ?? doc.rev) + 1
        await remote.insertPhases([{ ...doc, rev }])
        await db.phases.update(doc.id, { rev })
        await db.changes.add({ at: now(), entity: 'phase', entityId: doc.id, before: { rev: doc.rev }, after: { rev },
          device: device(), reason: 'konflikt synchronizacji: zachowano fazę z tego urządzenia, wersja z innego jest w historii serwera' })
        res.conflicts++
      }
    }
    await setSetting(K.f(doc.id), rev)
    res.phases++
  }
}

async function pullPhases(remote: Remote, res: SyncResult) {
  const since = await getSetting<string | null>(K.cursorF, null)
  const rows = await remote.pullPhases(since ? back(since) : null)
  let cursor = since
  for (const { doc, received_at } of rows) {
    if (!cursor || received_at > cursor) cursor = received_at
    const done = await synced(K.f(doc.id))
    if (doc.rev <= done) continue
    const local = await db.phases.get(doc.id)
    if (local && (local.rev ?? 1) > done) continue                  // lokalne niewysłane zmiany mają pierwszeństwo
    await db.phases.put(fromContractPhaseDoc(doc, local))
    await setSetting(K.f(doc.id), doc.rev)
    res.phases++
  }
  if (cursor) await setSetting(K.cursorF, cursor)
}
