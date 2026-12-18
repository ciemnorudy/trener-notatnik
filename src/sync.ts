import { db, type Entry, type Plan, type Session } from './db'
import {
  fromContractDays, fromContractSession, toContractPrograms, toContractSession,
  type ContractProgram, type ContractSession,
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
}

export interface SyncResult { pushed: number; pulled: number; conflicts: number; programs: number }

const K = {
  owner: 'sync:user',
  cursorS: 'sync:cursorS',
  cursorP: 'sync:cursorP',
  last: 'sync:last',
  s: (id: string) => `sync:s:${id}`,
  p: (id: string) => `sync:p:${id}`,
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
  const sessions = (await db.sessions.toArray()).filter((s) => !s.deletedAt)
  const map = new Map((await db.settings.where('key').startsWith('sync:s:').toArray()).map((r) => [r.key, r.value as number]))
  return sessions.filter((s) => (s.rev ?? 1) > (map.get(K.s(s.id)) ?? 0)).length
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
  const res: SyncResult = { pushed: 0, pulled: 0, conflicts: 0, programs: 0 }
  await pushPrograms(remote, res)
  await pushSessions(remote, res)
  await pullPrograms(remote, res)
  await pullSessions(remote, res)
  await setSetting(K.last, now())
  return res
}

// ---------- wysyłka ----------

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
  const sessions = (await db.sessions.toArray()).filter((s) => !s.deletedAt)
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
  await ensureExercises(doc.days.flatMap((d) => d.exercises.map((x) => ({ id: x.exercise_id, name: x.name }))))
  const all = await db.plans.toArray()
  const lineage = all.filter((p) => (p.lineageId ?? p.id) === doc.id).sort((a, b) => b.version - a.version)
  const days = fromContractDays(doc, (label) => lineage.flatMap((p) => p.days).find((d) => d.name === label)?.id ?? uid())
  const active = doc.status === 'active'
  const plan: Plan = {
    id: uid(),
    lineageId: doc.id,
    name: doc.name,
    version: Math.max(0, ...all.map((p) => p.version)) + 1,
    days,
    createdAt: doc.updated_at,
    supersededAt: active ? null : doc.updated_at,
    reason: doc.note ?? undefined,
  }
  await db.transaction('rw', db.plans, async () => {
    if (active) for (const p of all.filter((x) => x.supersededAt === null)) await db.plans.update(p.id, { supersededAt: doc.updated_at })
    await db.plans.add(plan)
  })
}

async function ensureExercises(list: { id: string | null; name: string }[]) {
  const have = await exerciseMap()
  for (const x of list) {
    const id = x.id ?? x.name
    if (!have.has(id)) {
      const ex = { id, name: x.name, createdAt: now(), updatedAt: now() }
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
    if (local?.deletedAt) continue                                  // usunięcie lokalne (poza kontraktem v1)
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

/** Wylogowanie nie kasuje danych; właściciel zostaje, żeby nie wysłać ich na inne konto. */
export async function forgetOwnerIfEmpty(): Promise<void> {
  if ((await db.sessions.count()) === 0) {
    await db.settings.where('key').startsWith('sync:').delete()
    await setSetting('userId', 'local')
  }
}
