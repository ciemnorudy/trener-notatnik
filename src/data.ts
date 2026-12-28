import { db, type Change, type Entry, type EntryTarget, type Exercise, type ExerciseMode, type MeasureValue, type Measurement, type Phase, type Plan, type PlanDay, type PlanItem, type PlanRuleDefault, type Recipe, type Session, type SetRow } from './db'
import { AUTO_CLOSE_H, applyChecks, daysBetween, doneSets, fmtDate, hasSetData, incomplete, levelKey, now, progressionTarget, slug, uid, withPlanRule, type Target } from './logic'
import { applyDiffs, draftItems, foldName, sessionPlanDiff, type PlanDiff, type SetupDraft } from './setup'
import { suspects } from './metrics'
import { fromContractDays, fromContractDefault, toContractPrograms, toContractSession, type ContractExport, type ContractProgram, type Identity } from './contract'

/** Operacje na danych. Jedyne miejsce zapisu do bazy. */

export function device(): Change['device'] {
  return typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches ? 'telefon' : 'komputer'
}

// ---------- ćwiczenia (biblioteka, kontrakt trener.exercise/1) ----------

const norm = (t: string) => t.trim().replace(/\s+/g, ' ')
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const knownAs = (e: Exercise, n: string) => same(e.name, n) || (e.aliases ?? []).some((a) => same(a, n))

/** Ćwiczenie o tej nazwie (albo aliasie); nowe, jeśli nie ma — z wybranym sposobem zapisu (B9; domyślnie kg × powt.). */
export async function ensureExercise(name: string, mode: ExerciseMode = 'weight'): Promise<Exercise> {
  const clean = norm(name)
  const all = await db.exercises.toArray()
  const found = all.find((e) => same(e.name, clean)) ?? all.find((e) => knownAs(e, clean))
  if (found) return found
  const base = slug(clean) || 'cwiczenie'
  const id = all.some((e) => e.id === base) ? `${base}_${uid().slice(0, 6)}` : base
  const ex: Exercise = { id, name: clean, createdAt: now(), updatedAt: now(), mode, rev: 1 }
  await db.exercises.add(ex)
  return ex
}

export async function exerciseMap(): Promise<Map<string, Exercise>> {
  return new Map((await db.exercises.toArray()).map((e) => [e.id, e]))
}

export async function exerciseList(): Promise<Exercise[]> {
  return (await db.exercises.toArray()).sort((a, b) => a.name.localeCompare(b.name, 'pl'))
}

/** Nazwy do wyboru (bez zarchiwizowanych). */
export async function exerciseNames(): Promise<string[]> {
  return (await exerciseList()).filter((e) => !e.archivedAt).map((e) => e.name)
}

export interface ExerciseInput {
  name: string
  mode: ExerciseMode
  counterweight?: boolean
  levels?: string[]
  defaultVariant: string | null
  note: string | null
}

/** Nowe ćwiczenie albo zmiana ustawień. Zmiana nazwy: stara zostaje aliasem; historia nie zmienia się (E2, E3). */
export async function saveExercise(id: string | null, input: ExerciseInput): Promise<Exercise> {
  const name = norm(input.name)
  if (!name) throw new Error('Wpisz nazwę ćwiczenia')
  return db.transaction('rw', db.exercises, db.changes, async () => {
    const all = await db.exercises.toArray()
    const clash = all.find((e) => e.id !== id && knownAs(e, name))
    if (clash) throw new Error(`„${name}” już jest w bibliotece${same(clash.name, name) ? '' : ` jako „${clash.name}”`}`)
    const ts = now()
    const fields = { mode: input.mode, counterweight: input.mode === 'weight' && !!input.counterweight, levels: input.mode === 'assist' ? cleanLevels(input.levels) : [], defaultVariant: blankOrNull(input.defaultVariant), note: blankOrNull(input.note) }
    if (!id) {
      const base = slug(name) || 'cwiczenie'
      const ex: Exercise = {
        id: all.some((e) => e.id === base) ? `${base}_${uid().slice(0, 6)}` : base,
        name, createdAt: ts, updatedAt: ts, rev: 1, aliases: [], archivedAt: null, ...fields,
      }
      await db.exercises.add(ex)
      return ex
    }
    const cur = all.find((e) => e.id === id)
    if (!cur) throw new Error('Nie ma takiego ćwiczenia')
    const aliases = [...(cur.aliases ?? [])]
    if (!same(cur.name, name) && !aliases.some((a) => same(a, cur.name))) aliases.push(cur.name)
    const next: Exercise = { ...cur, ...fields, name, aliases: aliases.filter((a) => !same(a, name)), updatedAt: ts, rev: (cur.rev ?? 1) + 1 }
    await db.exercises.put(next)
    await db.changes.add({ at: ts, entity: 'exercise', entityId: id, before: pick(cur), after: pick(next), device: device() })
    return next
  })
}

/** B13/W4: zmiana samego sposobu zapisu (z sali albo z ekranu „Plan gotowy”). Zapisane serie zostają, jak są. */
export async function setExerciseMode(id: string, mode: ExerciseMode): Promise<Exercise> {
  const cur = await db.exercises.get(id)
  if (!cur) throw new Error('Nie ma takiego ćwiczenia')
  if ((cur.mode ?? 'weight') === mode) return cur
  return saveExercise(id, { name: cur.name, mode, counterweight: cur.counterweight, levels: cur.levels, defaultVariant: cur.defaultVariant ?? null, note: cur.note ?? null })
}

export async function setExerciseArchived(id: string, archived: boolean): Promise<void> {
  await db.transaction('rw', db.exercises, db.changes, async () => {
    const cur = await db.exercises.get(id)
    if (!cur) return
    const ts = now()
    await db.exercises.put({ ...cur, archivedAt: archived ? ts : null, updatedAt: ts, rev: (cur.rev ?? 1) + 1 })
    await db.changes.add({ at: ts, entity: 'exercise', entityId: id, before: { archived: !!cur.archivedAt }, after: { archived }, device: device() })
  })
}

/** Gdzie ćwiczenie jest używane: liczba zapisów w historii i plany (najnowsze wersje). */
export async function exerciseUsage(): Promise<Map<string, { entries: number; plans: string[] }>> {
  const out = new Map<string, { entries: number; plans: string[] }>()
  const get = (id: string) => out.get(id) ?? (out.set(id, { entries: 0, plans: [] }), out.get(id)!)
  for (const e of await db.entries.toArray()) if (!e.deletedAt) get(e.exerciseId).entries++
  for (const p of await latestPlans()) {
    for (const id of new Set(p.days.flatMap((d) => d.items.map((i) => i.exerciseId)))) get(id).plans.push(p.name)
  }
  return out
}

/**
 * Buglog #4: rozdzielenie ćwiczenia, które w arkuszu dzieliło wiersz z innym (np. „Podciąganie lub ściąganie drążka”).
 * Zapisy z danym wariantem przechodzą do ćwiczenia `toName` (nowe, jeśli nie ma). Wariant zostaje przy zapisie,
 * bo niesie informację (np. kolor gumy). Każdy przeniesiony zapis = wpis w historii zmian i nowa rewizja sesji (K4).
 */
export async function moveVariantToExercise(fromId: string, variants: string[], toName: string): Promise<{ moved: number; to: Exercise }> {
  const want = new Set(variants.map((v) => norm(v).toLowerCase()).filter(Boolean))
  if (!want.size) throw new Error('Wybierz wariant do przeniesienia')
  if (!norm(toName)) throw new Error('Wpisz, do jakiego ćwiczenia przenieść')
  const to = await ensureExercise(toName)
  if (to.id === fromId) throw new Error('To to samo ćwiczenie')
  let moved = 0
  await db.transaction('rw', db.entries, db.sessions, db.changes, async () => {
    const list = (await db.entries.where('exerciseId').equals(fromId).toArray())
      .filter((e) => !e.deletedAt && e.variant && want.has(norm(e.variant).toLowerCase()))
    const ts = now()
    for (const e of list) {
      await db.entries.put({ ...e, exerciseId: to.id, nameSnapshot: to.name, updatedAt: ts })
      await touchSession(e.sessionId)
      await db.changes.add({ at: ts, entity: 'entry', entityId: e.id, before: { exerciseId: fromId, nameSnapshot: e.nameSnapshot },
        after: { exerciseId: to.id, nameSnapshot: to.name }, device: device(), reason: `rozdzielenie ćwiczenia: wariant „${e.variant}”` })
      moved++
    }
  })
  return { moved, to }
}

/** E8: szczeble bez pustych i bez powtórzeń (po normalizacji jak przy dopasowaniu serii). */
function cleanLevels(list: string[] | undefined): string[] {
  const out: string[] = []
  for (const raw of list ?? []) {
    const v = raw.trim().replace(/\s+/g, ' ')
    if (v && !out.some((x) => levelKey(x) === levelKey(v))) out.push(v)
  }
  return out
}

function blankOrNull(t: string | null | undefined): string | null {
  const v = (t ?? '').trim()
  return v ? v : null
}
function pick(e: Exercise) {
  return { name: e.name, mode: e.mode ?? 'weight', counterweight: !!e.counterweight, levels: e.levels ?? [], defaultVariant: e.defaultVariant ?? null, note: e.note ?? null }
}

// ---------- plany (kontrakt trener.program/1: wiele programów, jeden aktywny) ----------

const lineageOf = (p: Plan) => p.lineageId ?? p.id
const isActive = (p: Plan) => (p.status ?? 'active') === 'active'

/** Najnowsza wersja każdego planu. */
export async function latestPlans(): Promise<Plan[]> {
  const latest = new Map<string, Plan>()
  for (const p of await db.plans.toArray()) {
    const k = lineageOf(p)
    const cur = latest.get(k)
    if (!cur || p.version > cur.version || (p.version === cur.version && p.createdAt > cur.createdAt)) latest.set(k, p)
  }
  return [...latest.values()].sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || b.createdAt.localeCompare(a.createdAt))
}

/** Aktywny plan (najnowsza wersja). Gdyby po synchronizacji aktywne były dwa — wygrywa świeższy. */
export async function currentPlan(): Promise<Plan | undefined> {
  return (await latestPlans()).filter(isActive).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
}

export async function planById(lineageId: string): Promise<Plan | undefined> {
  return (await latestPlans()).find((p) => lineageOf(p) === lineageId)
}

/** Wersje jednego planu (domyślnie aktywnego), od najnowszej. */
export async function planHistory(lineageId?: string): Promise<Plan[]> {
  const cur = lineageId ? undefined : await currentPlan()
  const target = lineageId ?? (cur ? lineageOf(cur) : undefined)
  return (await db.plans.toArray()).filter((p) => !target || lineageOf(p) === target).sort((a, b) => b.version - a.version)
}

async function addVersion(prev: Plan | undefined, patch: Partial<Plan>, reason: string | undefined, lineageId?: string): Promise<Plan> {
  const ts = now()
  const plan: Plan = {
    id: uid(),
    name: prev?.name ?? 'Mój plan',
    days: prev?.days ?? [],
    status: prev?.status ?? 'active',
    description: prev?.description ?? '',
    defaultRule: prev?.defaultRule ?? null,
    ...patch,
    version: (prev?.version ?? 0) + 1,
    createdAt: ts,
    supersededAt: null,
    reason,
    lineageId: prev ? lineageOf(prev) : lineageId,
  }
  if (!plan.lineageId) plan.lineageId = plan.id
  if (prev) await db.plans.update(prev.id, { supersededAt: ts })
  await db.plans.add(plan)
  await db.changes.add({ at: ts, entity: 'plan', entityId: plan.id, before: prev?.id ?? null, after: { version: plan.version, status: plan.status }, device: device(), reason })
  return plan
}

/**
 * Zapis planu = nowa wersja; poprzednia zostaje w historii.
 * lineageId: undefined = aktywny plan, null = nowy plan (aktywny tylko, gdy żadnego aktywnego nie ma).
 * description i defaultRule: undefined = bez zmian względem poprzedniej wersji.
 */
export async function savePlan(name: string, days: PlanDay[], reason?: string, lineageId?: string | null, description?: string, defaultRule?: PlanRuleDefault | null): Promise<Plan> {
  return db.transaction('rw', db.plans, db.changes, async () => {
    const active = await currentPlan()
    const prev = lineageId === undefined ? active : lineageId === null ? undefined : await planById(lineageId)
    const status = prev?.status ?? (active ? 'archived' : 'active')
    const patch: Partial<Plan> = { name: name.trim() || 'Mój plan', days, status }
    if (description !== undefined) patch.description = description.trim()
    if (defaultRule !== undefined) patch.defaultRule = defaultRule
    return addVersion(prev, patch, reason)
  })
}

/** Ustaw plan jako aktywny; dotychczas aktywny przestaje nim być (obie zmiany jako nowe wersje). */
export async function activatePlan(lineageId: string): Promise<void> {
  await db.transaction('rw', db.plans, db.changes, async () => {
    const target = await planById(lineageId)
    if (!target) return
    for (const p of (await latestPlans()).filter((x) => isActive(x) && lineageOf(x) !== lineageId)) {
      await addVersion(p, { status: 'archived' }, `aktywny jest teraz „${target.name}”`)
    }
    if (!isActive(target)) await addVersion(target, { status: 'active' }, 'ustawiony jako aktywny')
  })
}

export async function deactivatePlan(lineageId: string): Promise<void> {
  await db.transaction('rw', db.plans, db.changes, async () => {
    const p = await planById(lineageId)
    if (p && isActive(p)) await addVersion(p, { status: 'archived' }, 'wyłączony')
  })
}

/** Kopia planu jako nowy, nieaktywny plan (treningi kopiowane, nie współdzielone). */
export async function duplicatePlan(lineageId: string, name: string): Promise<Plan> {
  return db.transaction('rw', db.plans, db.changes, async () => {
    const src = await planById(lineageId)
    if (!src) throw new Error('Nie ma takiego planu')
    return addVersion(undefined, { name: name.trim() || `${src.name} (kopia)`, days: src.days.map(copyDay), status: 'archived', description: src.description ?? '', defaultRule: src.defaultRule ? structuredClone(src.defaultRule) : null }, `kopia planu „${src.name}”`)
  })
}

/**
 * Stepper „Start”, krok 6: pierwszy plan z kreatora. Ćwiczenia powstają dopiero tutaj (porzucony kreator nie zostawia
 * nic w bibliotece); istniejące dostają wybrany sposób zapisu. Plan zapisuje się jak z edytora (pierwszy = aktywny).
 */
export async function finishSetup(draft: SetupDraft): Promise<Plan> {
  const ids = new Map<string, string>()
  for (const d of draft.days) for (const it of d.items) {
    const key = foldName(it.name)
    if (ids.has(key) || !it.name.trim()) continue
    const ex = await ensureExercise(it.name, it.mode)
    if ((ex.mode ?? 'weight') !== it.mode) await setExerciseMode(ex.id, it.mode)
    ids.set(key, ex.id)
  }
  const days: PlanDay[] = draft.days.map((d) => ({ ...newDay(d.name.trim()), items: draftItems(d.items.filter((i) => i.name.trim()), (n) => ids.get(foldName(n))!) }))
  return savePlan(draft.name, days, (await currentPlan()) ? 'nowy plan z konfiguracji' : 'pierwszy plan z konfiguracji', null)
}

/** B14: różnice zakończonej sesji z bieżącą wersją planu (ćwiczenia dodane, zamiany). Pusta lista = nic do pytania. */
export async function sessionDiffs(sessionId: string): Promise<{ plan: Plan; dayName: string; diffs: PlanDiff[] } | null> {
  const s = await db.sessions.get(sessionId)
  if (!s?.planId || !s.dayId) return null
  const src = await db.plans.get(s.planId)
  const plan = src ? await planById(lineageOf(src)) : undefined
  const day = plan?.days.find((d) => d.id === s.dayId)
  if (!plan || !day) return null
  const names = await exerciseMap()
  const diffs = sessionPlanDiff(await sessionEntries(sessionId), day.items, (id) => names.get(id)?.name ?? id)
  return diffs.length ? { plan, dayName: day.name, diffs } : null
}

/** B14: wybrane różnice → nowa wersja planu z powodem „po sesji z {data}”. Nic nie wybrano = plan bez zmian. */
export async function applySessionToPlan(sessionId: string, picks: PlanDiff[]): Promise<Plan | null> {
  if (!picks.length) return null
  const s = await db.sessions.get(sessionId)
  const found = await sessionDiffs(sessionId)
  if (!s || !found) return null
  const days = found.plan.days.map((d) => (d.id === s.dayId ? { ...d, items: applyDiffs(d.items, picks) } : d))
  const when = s.startedAt ? fmtDate(s.startedAt, true) : 'bez daty'
  return savePlan(found.plan.name, days, `po sesji z ${when}`, lineageOf(found.plan))
}

export function copyDay(d: PlanDay): PlanDay {
  return { ...structuredClone(d), id: uid() }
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
  for (const e of list) {
    if (e.deletedAt || !doneSets(e.sets).length) continue
    if ((await db.sessions.get(e.sessionId))?.deletedAt) continue     // usunięta sesja nie jest „poprzednio”
    return e
  }
  return undefined
}

/**
 * Podstawa celu z reguły planu: ostatnie wykonanie ćwiczenia z seriami, z pominięciem sesji oznaczonych „Deload”
 * (P1 z researchu planów) i wpisów w trybie tekstowym, których ukryte serie nie są widoczne (usterka 6).
 * `skipped` — ile nowszych wpisów pominięto (do zdania „dlaczego”). Data = początek sesji (import: górna granica albo brak).
 */
export async function targetBase(exerciseId: string, beforeSortKey: number): Promise<{ entry: Entry; startedAt: string | null; skipped: string[] } | undefined> {
  const h = await targetHistory(exerciseId, beforeSortKey, {}, 1)
  return h.entries[0] ? { entry: h.entries[0], startedAt: h.startedAt, skipped: h.skipped } : undefined
}

/**
 * Historia podstaw celu od najnowszej (P3: stan reguły wyliczany z dziennika), z kluczem historii (P4):
 * exercise — całe ćwiczenie · variant — ten sam wariant wpisu · slot — ta sama rola pozycji.
 * Pomija „Deload”, wpisy tekstem i usunięte (jak targetBase).
 */
export async function targetHistory(exerciseId: string, beforeSortKey: number, key: { by?: 'exercise' | 'variant' | 'slot'; variant?: string | null; role?: string | null } = {}, limit = 12):
  Promise<{ entries: Entry[]; startedAt: string | null; skipped: string[] }> {
  const list = await db.entries
    .where('[exerciseId+sortKey]')
    .between([exerciseId, -Infinity], [exerciseId, beforeSortKey], true, false)
    .reverse()
    .toArray()
  const norm_ = (t: string | null | undefined) => (t ?? '').trim().toLowerCase()
  const out: Entry[] = []
  const skipped: string[] = []
  let startedAt: string | null = null
  for (const e of list) {
    if (out.length >= limit) break
    if (e.deletedAt || !doneSets(e.sets).length) continue
    if (key.by === 'variant' && norm_(e.variant) !== norm_(key.variant)) continue
    if (key.by === 'slot' && norm_(e.role) !== norm_(key.role)) continue
    const s = await db.sessions.get(e.sessionId)
    if (!s || s.deletedAt) continue
    if (e.mode === 'text') { if (!out.length) skipped.push('wpis tekstem'); continue }
    if (e.events.includes('Deload')) { if (!out.length) skipped.push('deload'); continue }
    if (!out.length) startedAt = s.startedAt ?? null
    out.push(e)
  }
  return { entries: out, startedAt, skipped }
}

/** Pozycja planu dla ćwiczenia w sesji: wprost albo przez alternatywę; recepta alternatywy tylko, gdy ją ma (P5). */
export async function slotFor(s: Pick<Session, 'planId' | 'dayId'>, exerciseId: string): Promise<{ item: PlanItem; alt: boolean; recipe: (Recipe & { exerciseId: string }) | null; planVersion: number | null } | null> {
  if (!s.planId) return null
  const plan = await db.plans.get(s.planId)
  const items = plan?.days.find((d) => d.id === s.dayId)?.items ?? []
  // program/4: pozycja bez własnej reguły liczy cel według reguły planu
  const def = plan?.defaultRule ?? null
  const main = items.find((i) => i.exerciseId === exerciseId)
  if (main) return { item: main, alt: false, recipe: withPlanRule(main, def), planVersion: plan?.version ?? null }
  const via = items.find((i) => i.alternatives?.some((a) => a.exerciseId === exerciseId))
  if (!via) return null
  const a = via.alternatives!.find((x) => x.exerciseId === exerciseId)!
  const own = a.sets != null || !!a.reps?.trim() || !!a.ladder?.length || a.progression != null
  return { item: via, alt: true, recipe: own ? withPlanRule(a, def) : null, planVersion: plan?.version ?? null }
}

/**
 * Cel na dziś dla wpisu (P2–P5): reguła z planu (pozycja albo recepta alternatywy), historia według klucza,
 * odciążenie, przerwa od ostatniej podstawy. Null = brak reguły — kratki jak ostatnio.
 */
export async function targetFor(e: Entry, s: Session): Promise<(Target & { programRev?: number | null }) | null> {
  const slot = await slotFor(s, e.exerciseId)
  if (!slot?.recipe) return null
  const ex = await db.exercises.get(e.exerciseId)
  const by = slot.recipe.progression?.historyKey ?? 'exercise'
  const h = await targetHistory(e.exerciseId, e.sortKey, { by, variant: e.variant, role: e.role ?? slot.item.role ?? null })
  const t = progressionTarget(ex?.mode, slot.recipe, h.entries[0]?.sets ?? null, {
    counterweight: ex?.counterweight,
    daysSince: daysBetween(h.startedAt, s.startedAt ?? now()),
    note: skippedNote(h.skipped),
    history: h.entries.map((x) => x.sets),
  })
  return t ? { ...t, programRev: slot.planVersion } : null
}

/** Zdanie do „dlaczego”: co pominięto, licząc cel. */
export function skippedNote(skipped: string[] | undefined): string | null {
  if (!skipped?.length) return null
  const u = [...new Set(skipped)]
  return `pominięte: ${u.join(', ')}`
}

/** Cała historia jednego ćwiczenia, od najnowszej sesji (parytet z wierszem arkusza). */
export async function exerciseHistory(exerciseId: string): Promise<{ entry: Entry; session: Session }[]> {
  return (await historiesByExercise(await db.entries.where('exerciseId').equals(exerciseId).toArray())).get(exerciseId) ?? []
}

/** Historie wszystkich ćwiczeń naraz (wykresy progresu); bez pustych, usuniętych i z usuniętych sesji. */
export async function historiesByExercise(source?: Entry[]): Promise<Map<string, { entry: Entry; session: Session }[]>> {
  const entries = (source ?? await db.entries.toArray()).filter((e) => !e.deletedAt)
  const sessions = new Map((await db.sessions.bulkGet([...new Set(entries.map((e) => e.sessionId))]))
    .filter((s): s is Session => !!s && !s.deletedAt).map((s) => [s.id, s]))
  const out = new Map<string, { entry: Entry; session: Session }[]>()
  for (const entry of entries) {
    const session = sessions.get(entry.sessionId)
    if (!session) continue
    if (!(doneSets(entry.sets).length > 0 || entry.events.length > 0 || !!entry.note.trim() || !!entry.text?.trim())) continue
    out.set(entry.exerciseId, [...(out.get(entry.exerciseId) ?? []), { entry, session }])
  }
  for (const list of out.values()) list.sort((a, b) => b.session.sortKey - a.session.sortKey)
  return out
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
    const ex = names.get(item.exerciseId)
    // wariant zostaje do zmiany; bez historii — z planu, potem domyślny z biblioteki
    const fresh = newEntry(session, item.exerciseId, ex?.name, i, prev?.variant ?? item.variant ?? ex?.defaultVariant ?? null)
    if (item.role?.trim()) fresh.role = item.role.trim()          // P4: rola pozycji idzie do sesji
    entries.push(fresh)
  }
  await closeOpenSessions(Date.now(), true)
  await db.transaction('rw', db.sessions, db.entries, async () => {
    await db.sessions.add(session)
    await db.entries.bulkAdd(entries)
  })
  return session
}

/**
 * P8: sesja zamyka się sama — przy starcie następnej (all) albo po AUTO_CLOSE_H godzinach bez wpisu.
 * Koniec = chwila ostatniego wpisu. Sesja bez żadnego wyniku nie zostaje w historii (miękkie usunięcie ze śladem).
 */
export async function closeOpenSessions(nowMs = Date.now(), all = false): Promise<number> {
  const open = (await db.sessions.toArray()).filter((s) => !s.deletedAt && s.source === 'app' && !s.endedAt)
  let n = 0
  for (const s of open) {
    const last = new Date(s.updatedAt).getTime()
    if (!all && nowMs - last < AUTO_CLOSE_H * 3600_000) continue
    const entries = await sessionEntries(s.id)
    const empty = !entries.some(hasData) && !entries.some((e) => e.events.length || e.note.trim()) && !s.note?.trim()
    await db.transaction('rw', db.sessions, db.changes, async () => {
      if (empty) {
        await touchSession(s.id, { deletedAt: now() })
        await db.changes.add({ at: now(), entity: 'session', entityId: s.id, before: 'aktywna', after: 'usunięta', device: device(), reason: 'pusta sesja zamknięta automatycznie' })
      } else {
        await touchSession(s.id, { endedAt: s.updatedAt })
      }
    })
    n++
  }
  return n
}

/** T11 / P6: niepełne ćwiczenia sesji względem jej planu (pominięte serie i ćwiczenia się nie liczą). */
export async function incompleteOf(sessionId: string): Promise<{ entry: Entry; name: string; done: number; expected: number }[]> {
  const s = await db.sessions.get(sessionId)
  if (!s?.planId) return []
  const items = (await db.plans.get(s.planId))?.days.find((d) => d.id === s.dayId)?.items ?? []
  const out: { entry: Entry; name: string; done: number; expected: number }[] = []
  for (const e of await sessionEntries(sessionId)) {
    const it = items.find((i) => i.exerciseId === e.exerciseId) ?? items.find((i) => i.alternatives?.some((a) => a.exerciseId === e.exerciseId))
    const r = incomplete(e, it?.sets)
    if (r) out.push({ entry: e, name: e.nameSnapshot ?? e.exerciseId, ...r })
  }
  return out
}

/** Poprzednia sesja tego samego dnia planu (zakończona), np. ostatni „Dzień B” przed dzisiejszym. */
export async function previousSameDay(s: Session): Promise<Session | undefined> {
  if (!s.dayId) return undefined
  return (await sessionsDesc()).find((x) => x.id !== s.id && x.dayId === s.dayId && x.sortKey < s.sortKey && !!x.endedAt)
}

/** Jedna kratka serii (T15/T17): wartość, pominięcie albo wyczyszczenie. Zwraca poprzednie serie (do „Cofnij”). */
export async function setSlot(entryId: string, idx: number, value: SetRow | 'skip' | null): Promise<SetRow[]> {
  const e = await db.entries.get(entryId)
  if (!e) throw new Error('Brak ćwiczenia')
  const before = e.sets
  const sets = [...e.sets]
  while (sets.length <= idx) sets.push({ reps: null, kg: null })
  // usterka 2: strona L/P, czas i notatka serii nie mają kratki — wpis wyniku ich nie kasuje
  const old = sets[idx]
  const keep: Partial<SetRow> = {}
  if (old?.side != null) keep.side = old.side
  if (old?.note != null) keep.note = old.note
  if (old?.durationS != null && value !== 'skip' && value !== null) keep.durationS = old.durationS
  sets[idx] = value === 'skip' ? { reps: null, kg: null, skipped: true, ...keep } : value ? { ...keep, ...value } : { reps: null, kg: null, ...keep }
  await updateEntry(entryId, { sets })
  return before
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
  const e = newEntry(s, ex.id, ex.name, entries.length, prev?.variant ?? ex.defaultVariant ?? null)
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
    return updateEntry(entryId, { exerciseId: ex.id, nameSnapshot: ex.name, swappedFrom: from === ex.name ? null : from, variant: prev?.variant ?? null })
  }
  const s = await db.sessions.get(e.sessionId)
  if (!s) throw new Error('Brak sesji')
  // powrót do ćwiczenia z planu (buglog #5) nie jest kolejną zamianą
  const restoring = !!e.swappedFrom && same(e.swappedFrom, ex.name)
  const fresh = { ...newEntry(s, ex.id, ex.name, e.order + 1, prev?.variant ?? null), swappedFrom: restoring ? null : e.nameSnapshot ?? from }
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
  // P3: cel na dziś zapisuje się przy pierwszej wpisanej serii trwającej sesji (liczony poza transakcją — czyta plan i bibliotekę)
  let target: EntryTarget | null | undefined
  if (patch.sets && doneSets(patch.sets.filter((x) => x.kind !== 'warmup')).length) {
    const e0 = await db.entries.get(id)
    const s0 = e0 ? await db.sessions.get(e0.sessionId) : undefined
    if (e0 && s0 && !s0.endedAt && s0.source === 'app' && e0.target === undefined && e0.mode !== 'text') {
      const t = await targetFor(e0, s0)
      target = t ? { reps: t.reps, sets: t.sets, kg: t.kg, status: t.status, rule: t.rule, why: t.why, programRev: t.programRev ?? null, ...(t.perSet ? { perSet: t.perSet } : {}) } : null
    }
  }
  return db.transaction('rw', db.entries, db.sessions, db.changes, async () => {
    const e = await db.entries.get(id)
    if (!e) throw new Error('Brak ćwiczenia')
    const next: Entry = { ...e, ...patch, updatedAt: now() }
    if (target !== undefined && e.target === undefined) next.target = target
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
  while (out.length && !hasSetData(out[out.length - 1])) out.pop()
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

// ---------- pomiary ciała (kontrakt trener.measurement/1) ----------

export interface MeasurementInput { date: string; values: MeasureValue[]; note: string }

/** Pomiary od najstarszego (wykresy, pierwszy/ostatni). Bez usuniętych. */
export async function measurementsAsc(): Promise<Measurement[]> {
  return (await db.measurements.toArray()).filter((m) => !m.deletedAt)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
}

/** Nowy pomiar (id = null) albo poprawka: rev+1 i wpis w historii zmian. Nic nie jest nadpisywane bez śladu. */
export async function saveMeasurement(id: string | null, input: MeasurementInput): Promise<Measurement> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || Number.isNaN(Date.parse(input.date))) throw new Error('Podaj datę pomiaru')
  const values = input.values.filter((v) => Number.isFinite(v.value) && v.value > 0)
    .map((v) => ({ metric: v.metric, value: v.value, unit: v.unit, ...(v.metric.startsWith('x_') ? { label: v.label ?? v.metric } : {}) }))
  if (new Set(values.map((v) => v.metric)).size !== values.length) throw new Error('Ta sama miara wpisana dwa razy')
  if (!values.length) throw new Error('Wpisz co najmniej jeden wynik')
  const note = input.note.trim()
  const ts = now()
  return db.transaction('rw', db.measurements, db.changes, async () => {
    if (!id) {
      const m: Measurement = { id: uid(), date: input.date, values, note, createdAt: ts, updatedAt: ts, deletedAt: null, rev: 1 }
      await db.measurements.add(m)
      return m
    }
    const cur = await db.measurements.get(id)
    if (!cur || cur.deletedAt) throw new Error('Nie ma takiego pomiaru')
    const next: Measurement = { ...cur, date: input.date, values, note, updatedAt: ts, rev: (cur.rev ?? 1) + 1 }
    await db.measurements.put(next)
    await db.changes.add({ at: ts, entity: 'measurement', entityId: id, before: { date: cur.date, values: cur.values, note: cur.note },
      after: { date: next.date, values: next.values, note: next.note }, device: device() })
    return next
  })
}

export async function deleteMeasurement(id: string): Promise<void> {
  await db.transaction('rw', db.measurements, db.changes, async () => {
    const cur = await db.measurements.get(id)
    if (!cur || cur.deletedAt) return
    const ts = now()
    await db.measurements.put({ ...cur, deletedAt: ts, updatedAt: ts, rev: (cur.rev ?? 1) + 1 })
    await db.changes.add({ at: ts, entity: 'measurement', entityId: id, before: { date: cur.date, values: cur.values, note: cur.note },
      after: { deleted: true }, device: device() })
  })
}

/** F4.3: podejrzane wartości pomiarów, bez tych potwierdzonych („tak było”). Potwierdzenie dotyczy tej wartości — poprawka wraca do kolejki. */
export async function measurementInbox(): Promise<ReturnType<typeof suspects>> {
  const ok = new Map((await db.settings.where('key').startsWith('ok:m:').toArray()).map((r) => [r.key, r.value]))
  return suspects(await measurementsAsc()).filter((x) => ok.get(`ok:m:${x.m.id}:${x.metric}`) !== x.value).reverse()
}

export async function confirmMeasurement(id: string, metric: string, value: number): Promise<void> {
  await db.transaction('rw', db.settings, db.changes, async () => {
    await setSetting(`ok:m:${id}:${metric}`, value)
    await db.changes.add({ at: now(), entity: 'measurement', entityId: id, before: { metric, value, flag: 'suspect' }, after: { metric, value, flag: 'confirmed' },
      device: device(), reason: 'tak było naprawdę' })
  })
}

// ---------- fazy (kontrakt trener.phase/1) ----------

export type PhaseInput = Omit<Phase, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'rev'>

const DATE = /^\d{4}-\d{2}-\d{2}$/
const phaseView = (p: Phase) => { const { createdAt: _c, updatedAt: _u, rev: _r, deletedAt: _d, ...rest } = p; return rest }

export async function phasesAll(): Promise<Phase[]> {
  return (await db.phases.toArray()).filter((p) => !p.deletedAt)
}

/** Nowa faza (id = null) albo poprawka (rev+1, wpis w historii). F2: gdy ta faza trwa, poprzednia trwająca się kończy. */
export async function savePhase(id: string | null, input: PhaseInput): Promise<Phase> {
  for (const d of [input.start, input.end]) if (d && (!DATE.test(d) || Number.isNaN(Date.parse(d)))) throw new Error('Zła data')
  if (input.start && input.end && input.end < input.start) throw new Error('Koniec przed startem')
  if (input.status !== 'planned' && !input.start) throw new Error('Podaj datę startu')
  if (input.status === 'done' && !input.end) throw new Error('Podaj datę końca')
  const num = (v: number | null) => (v != null && Number.isFinite(v) && v >= 0 ? v : null)
  const clean: PhaseInput = {
    ...input,
    end: input.status === 'ongoing' ? null : input.end,
    goal: input.goal.trim(), otherActivity: input.otherActivity.trim(), note: input.note.trim(),
    kcal: input.kcal != null && input.kcal > 0 ? input.kcal : null,
    protein: num(input.protein), fat: num(input.fat), carbs: num(input.carbs),
    paceTarget: input.paceTarget != null && Number.isFinite(input.paceTarget) ? input.paceTarget : null,
    steps: num(input.steps) != null ? Math.round(input.steps!) : null,
    strengthPerWeek: num(input.strengthPerWeek), cardioPerWeek: num(input.cardioPerWeek), cardioMin: num(input.cardioMin),
  }
  const ts = now()
  return db.transaction('rw', db.phases, db.changes, async () => {
    let saved: Phase
    if (!id) {
      saved = { ...clean, id: uid(), createdAt: ts, updatedAt: ts, deletedAt: null, rev: 1 }
      await db.phases.add(saved)
    } else {
      const cur = await db.phases.get(id)
      if (!cur || cur.deletedAt) throw new Error('Nie ma takiej fazy')
      saved = { ...cur, ...clean, updatedAt: ts, rev: (cur.rev ?? 1) + 1 }
      await db.phases.put(saved)
      await db.changes.add({ at: ts, entity: 'phase', entityId: id, before: phaseView(cur), after: phaseView(saved), device: device() })
    }
    if (saved.status === 'ongoing') {
      for (const o of await db.phases.toArray()) {
        if (o.id === saved.id || o.deletedAt || o.status !== 'ongoing') continue
        const end = o.start && o.start > saved.start! ? o.start : saved.start
        const next: Phase = { ...o, status: 'done', end, updatedAt: ts, rev: (o.rev ?? 1) + 1 }
        await db.phases.put(next)
        await db.changes.add({ at: ts, entity: 'phase', entityId: o.id, before: { status: o.status, end: o.end }, after: { status: 'done', end },
          device: device(), reason: 'rozpoczęto nową fazę' })
      }
    }
    return saved
  })
}

/** F2.2: ramy fazy w kolejnych zapisach z tego urządzenia (historia zmian). Pełna historia jest w rewizjach na serwerze. */
export async function phaseLocalHistory(id: string): Promise<{ at: string; phase: Partial<Phase> }[]> {
  const log = (await db.changes.where('entityId').equals(id).toArray()).filter((c) => c.entity === 'phase').sort((a, b) => a.at.localeCompare(b.at))
  const out: { at: string; phase: Partial<Phase> }[] = []
  for (const c of log) {
    if (!out.length && c.before && typeof c.before === 'object' && 'kcal' in c.before) out.push({ at: '', phase: c.before as Partial<Phase> })
    if (c.after && typeof c.after === 'object' && 'kcal' in c.after) out.push({ at: c.at, phase: c.after as Partial<Phase> })
  }
  return out
}

export async function deletePhase(id: string): Promise<void> {
  await db.transaction('rw', db.phases, db.changes, async () => {
    const cur = await db.phases.get(id)
    if (!cur || cur.deletedAt) return
    const ts = now()
    await db.phases.put({ ...cur, deletedAt: ts, updatedAt: ts, rev: (cur.rev ?? 1) + 1 })
    await db.changes.add({ at: ts, entity: 'phase', entityId: id, before: phaseView(cur), after: { deleted: true }, device: device() })
  })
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
    measurements?: Measurement[]
    phases?: Phase[]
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
      measurements: await db.measurements.toArray(),
      phases: await db.phases.toArray(),
    },
  }
}

/** Import scala po id (nowsze updatedAt wygrywa). Służy do przywracania kopii i do importu historii. */
export async function importAll(raw: unknown): Promise<{ sessions: number; entries: number; exercises: number; plans: number; measurements: number; phases: number }> {
  const dump = raw as Dump
  const schema = (raw as { schema?: string } | null)?.schema
  if (typeof schema === 'string' && schema.startsWith('trener.program/')) throw new Error('To plik planu, a nie kopia danych. Wczytasz go w Plan → Wczytaj plan z pliku.')
  if (!dump || dump.format !== FORMAT || !dump.data) throw new Error('To nie jest plik eksportu notatnika.')
  const d = dump.data
  const counts = { sessions: 0, entries: 0, exercises: 0, plans: 0, measurements: 0, phases: 0 }
  await db.transaction('rw', [db.exercises, db.plans, db.sessions, db.entries, db.changes, db.measurements, db.phases], async () => {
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
    for (const m of d.measurements ?? []) {
      const cur = await db.measurements.get(m.id)
      if (!cur || cur.updatedAt < m.updatedAt) { await db.measurements.put(m); counts.measurements++ }
    }
    for (const p of d.phases ?? []) {
      const cur = await db.phases.get(p.id)
      if (!cur || cur.updatedAt < p.updatedAt) { await db.phases.put(p); counts.phases++ }
    }
    for (const c of d.changes ?? []) {
      const { id: _drop, ...rest } = c
      await db.changes.add(rest)
    }
  })
  return counts
}

/** Po imporcie może być kilka „bieżących” planów: zostaje najnowszy, reszta superseded. */
/** Po imporcie: w każdym planie jedna bieżąca wersja, aktywny najwyżej jeden plan (świeższy). */
async function keepOneCurrentPlan() {
  const all = await db.plans.toArray()
  const groups = new Map<string, Plan[]>()
  for (const p of all) groups.set(lineageOf(p), [...(groups.get(lineageOf(p)) ?? []), p])
  for (const versions of groups.values()) {
    const cur = versions.filter((p) => p.supersededAt === null).sort((a, b) => b.version - a.version || b.createdAt.localeCompare(a.createdAt))
    for (const p of cur.slice(1)) await db.plans.update(p.id, { supersededAt: now() })
  }
  const active = (await latestPlans()).filter(isActive).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  for (const p of active.slice(1)) await db.plans.update(p.id, { status: 'archived' })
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

/** Eksport w formacie wymiany (kontrakty trener.session/4 i trener.program/4). Bez usuniętych. */
/**
 * Przekazanie planu (F6.1, D4 „na teraz”): jeden dokument `trener.program/4` — bieżąca wersja planu.
 * Bez sesji, bez pomiarów, bez historii wersji.
 */
export async function planFile(lineageId: string): Promise<{ name: string; doc: ContractProgram }> {
  const versions = (await db.plans.toArray()).filter((p) => (p.lineageId ?? p.id) === lineageId)
  if (!versions.length) throw new Error('Nie ma takiego planu')
  const docs = toContractPrograms(versions, await exerciseMap(), await identity())
  const doc = docs[docs.length - 1]
  return { name: doc.name, doc }
}

export interface PlanImport { plan: Plan; exercises: number; created: string[] }

/**
 * Wczytanie przekazanego planu jako NOWEGO planu (nigdy nadpisanie). Ćwiczenia dopasowane po nazwie lub aliasie
 * w bibliotece; brakujące dopisane. Identyfikatory, status i daty z pliku są pomijane — liczy się treść.
 */
export async function importPlanFile(raw: unknown): Promise<PlanImport> {
  const doc = raw as Partial<ContractProgram> & { format?: string }
  if (doc?.format === 'trener.export/1') throw new Error('To kopia wszystkich danych, nie pojedynczy plan. Wczytasz ją w Ustawieniach.')
  if (!['trener.program/1', 'trener.program/2', 'trener.program/3', 'trener.program/4'].includes(doc?.schema ?? '')) throw new Error('To nie jest plik planu.')
  if (!Array.isArray(doc.days) || !doc.days.every((d) => Array.isArray(d?.exercises))) throw new Error('Plik planu jest uszkodzony: brak treningów.')
  const names = new Set<string>()
  // /3: sposób zapisu i odciążenie z pliku — tylko dla ćwiczeń, których jeszcze nie ma (usterka 10)
  const modes = new Map<string, { mode: ExerciseMode; counterweight: boolean }>()
  const take = (n: string, m: string | null | undefined, cw: boolean | null | undefined) => {
    if (!modes.has(n) && (m === 'weight' || m === 'bodyweight' || m === 'assist')) modes.set(n, { mode: m, counterweight: m === 'weight' && !!cw })
  }
  for (const d of doc.days) for (const x of d.exercises) {
    if (!x?.name?.trim()) throw new Error('Plik planu jest uszkodzony: ćwiczenie bez nazwy.')
    names.add(x.name)
    take(x.name, x.exercise_mode, x.counterweight)
    for (const a of x.alternatives ?? []) if (a?.name?.trim()) { names.add(a.name); take(a.name, a.exercise_mode, a.counterweight) }
  }
  const before = new Set((await db.exercises.toArray()).map((e) => e.id))
  const ids = new Map<string, string>()
  const created: string[] = []
  for (const n of names) {
    const m = modes.get(n)
    let ex = await ensureExercise(n, m?.mode ?? 'weight')
    if (!before.has(ex.id) && m?.counterweight && !ex.counterweight) {
      ex = await saveExercise(ex.id, { name: ex.name, mode: ex.mode ?? 'weight', counterweight: true, levels: ex.levels, defaultVariant: ex.defaultVariant ?? null, note: ex.note ?? null })
    }
    ids.set(n, ex.id)
    if (!before.has(ex.id) && !created.includes(ex.name)) created.push(ex.name)
  }
  const plain: ContractProgram = {
    ...(doc as ContractProgram),
    days: doc.days.map((d) => ({
      ...d,
      exercises: d.exercises.map((x) => ({
        ...x, exercise_id: ids.get(x.name)!,
        alternatives: (x.alternatives ?? []).filter((a) => a?.name?.trim()).map((a) => ({ ...a, exercise_id: ids.get(a.name)! })),
      })),
    })),
  }
  const days = fromContractDays(plain, () => uid())
  const taken = new Set((await latestPlans()).map((p) => p.name.trim().toLowerCase()))
  const base = (doc.name ?? '').trim() || 'Wczytany plan'
  const name = taken.has(base.toLowerCase()) ? `${base} (wczytany)` : base
  const plan = await savePlan(name, days, 'wczytany z pliku', null, doc.description ?? '', fromContractDefault(plain))
  return { plan, exercises: names.size, created }
}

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
  await db.transaction('rw', [db.exercises, db.plans, db.sessions, db.entries, db.changes, db.settings, db.measurements, db.phases], async () => {
    await Promise.all([db.phases.clear(), db.exercises.clear(), db.plans.clear(), db.sessions.clear(), db.entries.clear(), db.changes.clear(), db.settings.clear(), db.measurements.clear()])
  })
}
