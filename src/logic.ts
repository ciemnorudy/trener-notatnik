import type { Entry, PlanRuleDefault, Progression, Recipe, Session, SetRow } from './db'

/** Czyste funkcje: formatowanie, sygnały jakości danych. Bez bazy, łatwe do testów. */

export const LIMITS = {
  jump: 1.3,        // kg > 1,3 × poprzednio → sygnał (jak kwarantanna w starym parserze)
  maxReps: 50,
  maxKg: 300,
}

/** Zdarzenia do wyboru na sali (T13). „Skip” = przycisk „Pomiń ćwiczenie dziś”, „Zamiana” zapisuje sama zamiana ćwiczenia. */
export const EVENTS = ['Deload', 'Ból / dyskomfort', 'Brak sprzętu'] as const
/** Nazwa zdarzenia na ekranie (w danych zostaje „Skip” — kontrakt K11). */
export const eventLabel = (ev: string) => (ev === 'Skip' ? 'Pominięte' : ev)

export function parseNum(raw: string): number | null {
  const t = raw.trim().replace(',', '.')
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? n : null
}

export function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined) return ''
  return String(Math.round(n * 100) / 100).replace('.', ',')
}

/** Wiersz serii coś zawiera: wynik albo świadome pominięcie (T17). */
export function hasSetData(s: SetRow): boolean {
  return s.reps !== null || s.kg !== null || !!s.skipped || !!s.assist || s.durationS != null
}

/** Odmiana: 1 powtórzenie, 2–4 powtórzenia, 5+ powtórzeń (12–14 też „powtórzeń”). */
export function repsWord(n: number): string {
  if (n === 1) return 'powtórzenie'
  const d = n % 10, t = n % 100
  return d >= 2 && d <= 4 && (t < 12 || t > 14) ? 'powtórzenia' : 'powtórzeń'
}

/** Seria zrobiona: powtórzenia albo czas (K7: plank, izometria — usterka 3 z researchu planów). */
export function doneSets(sets: SetRow[]): SetRow[] {
  return sets.filter((s) => (s.reps !== null && s.reps > 0) || (s.reps === null && (s.durationS ?? 0) > 0))
}

/** Seria na czas: „45 s” · „45 s × 10” (z obciążeniem). */
function fmtTime_(s: SetRow): string {
  return `${s.durationS} s${s.kg !== null ? ` × ${fmtNum(s.kg)}` : ''}`
}

/** Jedna seria: „5×107” · „8 (czerwona guma)” · „12” · „45 s”. */
export function fmtSet(s: SetRow): string {
  if (s.reps === null && s.durationS) return fmtTime_(s)
  if (s.kg !== null) return `${s.reps}×${fmtNum(s.kg)}`
  return s.assist ? `${s.reps} (${s.assist})` : `${s.reps}`
}

/** „5/4/4 × 107” · „6/6/6 powt.” · „8/8/6 · czerwona guma” · „4×28, 6×26, 6×26” */
export function fmtSets(sets: SetRow[]): string {
  const done = doneSets(sets)
  if (!done.length) return ''
  if (done.some((s) => s.reps === null)) return done.map(fmtSet).join(', ')
  const kgs = new Set(done.map((s) => s.kg))
  const assists = new Set(done.map((s) => s.assist ?? null))
  const reps = done.map((s) => s.reps).join('/')
  if (kgs.size === 1 && assists.size === 1) {
    const kg = done[0].kg
    const as = done[0].assist
    if (kg !== null) return `${reps} × ${fmtNum(kg)}`
    return as ? `${reps} · ${as}` : `${reps} powt.`
  }
  return done.map(fmtSet).join(', ')
}

export interface Check {
  suspect: boolean
  reason?: string
  suggestion?: number | null
}

/** Sygnał, nie blokada: podejrzana wartość względem poprzedniego razu albo poza zakresem. */
export function checkSet(set: SetRow, idx: number, prev: SetRow[] | null): Check {
  if (set.reps !== null && set.reps > LIMITS.maxReps) {
    return { suspect: true, reason: `${set.reps} powtórzeń? To więcej niż ${LIMITS.maxReps}.` }
  }
  if (set.kg === null) return { suspect: false }
  if (set.kg > LIMITS.maxKg) {
    return { suspect: true, reason: `${fmtNum(set.kg)} kg? To więcej niż ${LIMITS.maxKg} kg.`, suggestion: guess(set.kg, prev, idx) }
  }
  if (set.kind === 'warmup') return { suspect: false }          // P6: rozgrzewka jest lżejsza z założenia — bez porównania
  const ref = refKg(prev, idx)
  if (ref !== null && ref > 0 && set.kg > ref * LIMITS.jump) {
    return {
      suspect: true,
      reason: `${fmtNum(set.kg)} kg? Poprzednio ${fmtNum(ref)} kg.`,
      suggestion: guess(set.kg, prev, idx),
    }
  }
  return { suspect: false }
}

function refKg(prev: SetRow[] | null, idx: number): number | null {
  // P6: punktem odniesienia są serie bez rozgrzewki (seria 1 dziś ↔ pierwsza robocza poprzednio)
  const done = prev ? doneSets(prev).filter((s) => s.kg !== null && s.kind !== 'warmup') : []
  if (!done.length) return null
  return (done[idx] ?? done[done.length - 1]).kg
}

/** Najbardziej prawdopodobna literówka: dodatkowe zero (160 → 16), inaczej poprzednia wartość. */
function guess(kg: number, prev: SetRow[] | null, idx: number): number | null {
  const ref = refKg(prev, idx)
  if (ref === null) return null
  const tenth = kg / 10
  return Math.abs(tenth - ref) <= ref * 0.3 ? tenth : ref
}

export function applyChecks(sets: SetRow[], prev: SetRow[] | null): SetRow[] {
  let work = 0
  return sets.map((s) => {
    const i = s.kind === 'warmup' ? 0 : work++                    // numer serii bez rozgrzewek
    if (s.flag === 'confirmed') return s
    const c = checkSet(s, i, prev)
    return c.suspect ? { ...s, flag: 'suspect', reason: c.reason } : { ...s, flag: null, reason: undefined }
  })
}

const DAYS = ['nd', 'pon', 'wt', 'śr', 'czw', 'pt', 'sob']

export function fmtDate(iso: string, withYear = false): string {
  const d = new Date(iso)
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  return `${DAYS[d.getDay()]} ${dd}.${mm}${withYear ? '.' + d.getFullYear() : ''}`
}

export function fmtTime(iso: string): string {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function sessionLabel(s: Session): string {
  if (s.startedAt) return fmtDate(s.startedAt, new Date(s.startedAt).getFullYear() !== new Date().getFullYear())
  return s.dateNote ?? 'bez daty'
}

export function sessionTitle(s: Session): string {
  return `${s.dayName} · ${sessionLabel(s)}`
}

export function minutes(s: Session): number | null {
  if (!s.startedAt || !s.endedAt) return null
  return Math.round((new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime()) / 60000)
}

export function suspectCount(entries: Entry[]): number {
  return entries.reduce((n, e) => n + e.sets.filter((s) => s.flag === 'suspect').length, 0)
}

export function uid(): string {
  return crypto.randomUUID()
}

export function now(): string {
  return new Date().toISOString()
}

export function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
}

/** Polska odmiana liczebnika: plural(2, 'ćwiczenie', 'ćwiczenia', 'ćwiczeń') → „2 ćwiczenia”. */
export function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10
  const t = n % 100
  const w = n === 1 ? one : d >= 2 && d <= 4 && (t < 12 || t > 14) ? few : many
  return `${n} ${w}`
}
export const exercisesN = (n: number) => plural(n, 'ćwiczenie', 'ćwiczenia', 'ćwiczeń')

// ---------- szybki wpis całego ćwiczenia jednym ciągiem (parytet z komórką arkusza) ----------

export type QuickMode = 'weight' | 'bodyweight' | 'assist'
export type Quick = { sets: SetRow[]; error?: undefined } | { sets?: undefined; error: string }

const NUM = '(\\d+(?:[.,]\\d+)?)'
const MAX_SETS = 20

/**
 * „10×50, 8×60” · „5/5/5 × 60” · „3×5×100” (serie × powt. × kg) · „10;50/7;60” (jak w arkuszu)
 * · „15/12/10” (same powtórzenia) · „8/8/6 czerwona” (guma). Nic nie zgaduje: czego nie rozumie, zwraca jako błąd.
 */
export function parseQuick(raw: string, mode: QuickMode): Quick {
  const t = raw.trim().toLowerCase().replace(/[×*]/g, 'x').replace(/\s*([x;:])\s*/g, '$1').replace(/\s*\/\s*/g, '/')
  if (!t) return { error: 'Wpisz serie, np. 10×50, 8×60.' }
  const kg = (s: string) => Number(s.replace(',', '.'))
  const reps = (s: string) => Number(s)

  if (mode === 'assist') {
    const m = t.match(/^(\d+(?:[/,\s]+\d+)*)\s*(.*)$/)
    if (!m) return { error: 'Zacznij od powtórzeń, np. 8/8/6 czerwona.' }
    if (/^[x;:]/.test(m[2])) return { error: 'Tu zamiast kilogramów wpisz opis wspomagania, np. 8/8/6 czerwona.' }
    const list = m[1].split(/[/,\s]+/).filter(Boolean).map(reps)
    const assist = m[2].replace(/^[·\-–,]\s*/, '').trim() || null
    return check(list.map((r) => ({ reps: r, kg: null, assist })))
  }

  let m = t.match(new RegExp(`^(\\d+)x(\\d+)x${NUM}$`))           // 3×5×100
  if (m) return check(Array.from({ length: reps(m[1]) }, () => ({ reps: reps(m![2]), kg: kg(m![3]) })))
  m = t.match(new RegExp(`^(\\d+(?:/\\d+)+)x${NUM}$`))              // 5/5/5×60
  if (m) return check(m[1].split('/').map((r) => ({ reps: reps(r), kg: kg(m![2]) })))

  const parts = t.split(/\/|,\s+|\s+/).filter(Boolean)
  const sets: SetRow[] = []
  for (const p of parts) {
    const pm = p.match(new RegExp(`^(\\d+)(?:[x;:]${NUM})?$`))
    if (!pm) return { error: `Nie rozumiem „${p}”. Przykład: 10×50, 8×60.` }
    sets.push({ reps: reps(pm[1]), kg: pm[2] === undefined ? null : kg(pm[2]) })
  }
  return check(sets)
}

function check(sets: SetRow[]): Quick {
  if (!sets.length) return { error: 'Brak serii.' }
  if (sets.length > MAX_SETS) return { error: `To ${sets.length} serii — więcej niż ${MAX_SETS}. Literówka?` }
  if (sets.some((s) => !Number.isInteger(s.reps) || (s.reps ?? 0) <= 0)) return { error: 'Powtórzenia muszą być liczbą całkowitą większą od zera.' }
  return { sets }
}

/** Nagłówek kolumny ciężaru według ustawień ćwiczenia. */
export function loadLabel(mode: QuickMode, counterweight?: boolean): string {
  if (mode === 'assist') return 'guma'
  if (mode === 'bodyweight') return '+kg'
  return counterweight ? 'kg odc.' : 'kg'
}

// ---------- progres siły (parytet z „Progres (dane)” i „Wykresy”) ----------

/** Szacowany 1RM wzorem Epleya: kg × (1 + powt./30). Szacunek do porównywania sesji, nie cel. */
export function e1rm(reps: number, kg: number): number {
  return kg * (1 + reps / 30)
}

/** e1rm — ciężar; reps — suma powtórzeń (masa ciała, guma); assistKg — najmniejsze odciążenie (mniej = mniej pomocy);
 *  level — najtrudniejsza guma w sesji wg kolejności z ustawień ćwiczenia (E10). */
export type Measure = 'e1rm' | 'reps' | 'assistKg' | 'level'

/** E9: klucz porównania nazwy gumy — małe litery, bez słowa „guma”, pojedyncze spacje. */
export function levelKey(text: string): string {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !/^gum(a|y|ą|ie|ę|om)$/u.test(w)).join(' ')
}

/** Numer szczebla (1 = najłatwiejszy) dla opisu wspomagania serii; null = spoza listy. */
export function levelOf(assist: string | null | undefined, levels: string[] | undefined): number | null {
  if (!assist || !levels?.length) return null
  const k = levelKey(assist)
  if (!k) return null
  const i = levels.findIndex((l) => levelKey(l) === k)
  return i < 0 ? null : i + 1
}

export function measureFor(mode: QuickMode | undefined, counterweight?: boolean, levels?: string[]): Measure {
  if (mode === 'assist' && levels?.length) return 'level'
  if ((mode ?? 'weight') !== 'weight') return 'reps'
  return counterweight ? 'assistKg' : 'e1rm'
}

export const MEASURES: Record<Measure, { label: string; unit: string; help: string }> = {
  e1rm: {
    label: 'szac. 1RM', unit: 'kg',
    help: 'Szacowany 1RM z najlepszej serii sesji (Epley: kg × (1 + powt./30)). Liczony, nie testowany — służy do porównania sesji między sobą; najdokładniejszy przy 3–10 powtórzeniach.',
  },
  reps: { label: 'suma powtórzeń', unit: 'powt.', help: 'Suma powtórzeń ze wszystkich serii sesji.' },
  assistKg: { label: 'odciążenie', unit: 'kg', help: 'Najmniejsze odciążenie w sesji. Niżej na wykresie = mniej pomocy maszyny.' },
  level: {
    label: 'guma', unit: '',
    help: 'Najtrudniejsza guma w sesji, według kolejności z ustawień ćwiczenia (wyżej = trudniej). Seria z gumą spoza listy nie ma szczebla — zostaje w historii tekstem.',
  },
}

/** Wartość jednej sesji ćwiczenia w danej mierze; null, gdy nie ma z czego liczyć. */
/** variant: gdy seria nie ma opisu gumy, liczy się wariant wpisu (np. „Czerwona guma” z importu arkusza). */
export function entryValue(sets: SetRow[], measure: Measure, levels?: string[], variant?: string | null): number | null {
  const done = doneSets(sets)
  if (!done.length) return null
  if (measure === 'level') {
    const ls = done.map((s) => levelOf(s.assist || variant, levels)).filter((x): x is number => x !== null)
    return ls.length ? Math.max(...ls) : null
  }
  if (measure === 'reps') return done.reduce((n, s) => n + (s.reps ?? 0), 0)
  const withKg = done.filter((s) => s.kg !== null && s.kg > 0 && s.reps !== null)
  if (!withKg.length) return null
  if (measure === 'assistKg') return Math.min(...withKg.map((s) => s.kg!))
  return Math.round(Math.max(...withKg.map((s) => e1rm(s.reps!, s.kg!))) * 10) / 10
}

export interface ProgressPoint { x: number; value: number; variant: string; entry: Entry; session: Session }

/** Punkty wykresu od najstarszej sesji; x = kolejna sesja z tym ćwiczeniem (daty importu bywają nieznane). */
export function progressPoints(rows: { entry: Entry; session: Session }[], measure: Measure, levels?: string[]): ProgressPoint[] {
  const asc = [...rows].sort((a, b) => a.session.sortKey - b.session.sortKey)
  const out: ProgressPoint[] = []
  asc.forEach(({ entry, session }, x) => {
    if (entry.mode === 'text') return
    const value = entryValue(entry.sets, measure, levels, entry.variant)
    if (value !== null) out.push({ x, value, variant: entry.variant ?? 'podstawowy', entry, session })
  })
  return out
}

/**
 * Miara dla historii ćwiczenia: z ustawień, ale gdy ćwiczenie „ciężarowe” prawie nie ma kilogramów
 * (np. rolka zaimportowana bez trybu), liczymy sumę powtórzeń — inaczej wykres pokazywałby przypadkowe serie.
 */
export function pickMeasure(rows: { entry: Entry }[], mode: QuickMode | undefined, counterweight?: boolean, levels?: string[]): Measure {
  const m = measureFor(mode, counterweight, levels)
  if (m === 'level') {
    // lista gum jest, ale żadna seria do niej nie pasuje → jak dotąd suma powtórzeń
    return rows.some((r) => r.entry.mode !== 'text' && entryValue(r.entry.sets, 'level', levels, r.entry.variant) !== null) ? 'level' : 'reps'
  }
  if (m !== 'e1rm') return m
  const withSets = rows.filter((r) => r.entry.mode !== 'text' && doneSets(r.entry.sets).length)
  const withKg = withSets.filter((r) => entryValue(r.entry.sets, 'e1rm') !== null)
  return withSets.length && withKg.length * 2 < withSets.length ? 'reps' : 'e1rm'
}

// ---------- recepta planu (kontrakt trener.program/2, Q4) ----------

/**
 * Dół przedziału z arkusza: ⌊(30 + góra) × ciężar / (ciężar + skok) − 30⌋ — Epley odwrotnie,
 * czyli ile powtórzeń przy tym samym wysiłku po dołożeniu skoku. Tylko w edytorze planu, na prośbę.
 * Null, gdy wzór nie jest wiarygodny (góra poza 3–12) albo brak danych.
 */
export function lowerBound(top: number | null, kg: number | null, step: number | null): number | null {
  if (top == null || kg == null || step == null || top < 3 || top > 12 || kg <= 0 || step <= 0) return null
  const v = Math.floor(((30 + top) * kg) / (kg + step) - 30 + 1e-9)
  return v >= 1 ? v : null
}

/** Pierwsza liczba z pola „obciążenie” planu („85”, „62,5 kg”); kolor gumy → null. */
export function loadKg(load: string | null | undefined): number | null {
  const m = (load ?? '').replace(',', '.').match(/^\s*(\d+(?:\.\d+)?)\s*(kg)?\s*$/i)
  return m ? Number(m[1]) : null
}

/** „Ciężar teraz” (F3.6): najcięższa seria z ostatniej sesji z kilogramami. */
export function heaviest(sets: SetRow[]): number | null {
  const kg = sets.filter((s) => s.kg != null && s.kg > 0 && s.flag !== 'suspect').map((s) => s.kg!)
  return kg.length ? Math.max(...kg) : null
}

/** Linia recepty na sali: „3 × 6–12 · RIR 1–2 · 60 · skok 2,5 kg”. Tylko to, co zapisano w planie. */
export function prescriptionLine(it: { sets?: number | null; reps?: string | null; load?: string | null; rir?: string | null; stepKg?: number | null; stepText?: string | null }, withLoad = true): string {
  const head = `${it.sets ?? ''}${it.sets && it.reps ? ' × ' : ''}${it.reps ?? ''}`
  const parts = [head, it.rir ? `RIR ${it.rir}` : '', withLoad ? it.load ?? '' : '',
    it.stepKg != null ? `skok ${fmtNum(it.stepKg)} kg` : it.stepText ? `skok: ${it.stepText}` : '']
  return parts.filter(Boolean).join(' · ')
}

// ---------- ekran treningu: kratki serii (decyzje T1, T11, T15, T17, P8) ----------

/** Sesja zamyka się sama po tylu godzinach bez wpisu (P8). */
export const AUTO_CLOSE_H = 4

/** Pozycja planu potrzebna kratkom: liczba serii, przedział powtórzeń, obciążenie, reguła progresji. */
export interface SlotPlan { sets?: number | null; reps?: string | null; load?: string | null; stepKg?: number | null; stepText?: string | null; ladder?: string[] | null; progression?: Progression | null }

// ---------- progresja z planu (PROG-001: double progression po drabince; decyzja Pawła 26.12.2026, buglog #2/#6) ----------

/** Szczebel „3x8” → 3 serie po co najmniej 8 powtórzeń. Null, gdy to nie szczebel. */
export function parseRung(text: string): { sets: number; reps: number } | null {
  const m = text.trim().toLowerCase().replace(/×/g, 'x').match(/^(\d+)\s*x\s*(\d+)$/)
  return m && Number(m[1]) > 0 && Number(m[2]) > 0 ? { sets: Number(m[1]), reps: Number(m[2]) } : null
}

/** Przedział „6–12” → [6, 12]; jedna liczba → [n, n]; inaczej null. */
export function repsRange(reps: string | null | undefined): [number, number] | null {
  const t = (reps ?? '').trim()
  const r = t.match(/^(\d+)\s*[–—-]\s*(\d+)$/)
  if (r) return Number(r[1]) <= Number(r[2]) ? [Number(r[1]), Number(r[2])] : null
  return /^\d+$/.test(t) ? [Number(t), Number(t)] : null
}

/**
 * Drabinka pozycji planu: zapisane szczeble, a bez nich — co jedno powtórzenie w przedziale
 * („3 × 6–8” → 3x6, 3x7, 3x8). Pusta, gdy plan nie zna serii albo przedziału.
 */
export function ladderOf(item: SlotPlan | null | undefined): { sets: number; reps: number }[] {
  const own = (item?.ladder ?? []).map(parseRung).filter((x): x is { sets: number; reps: number } => !!x)
  if (own.length) return own
  const r = repsRange(item?.reps)
  if (!r || !item?.sets) return []
  return Array.from({ length: r[1] - r[0] + 1 }, (_, i) => ({ sets: item.sets!, reps: r[0] + i }))
}

/**
 * Ciężar roboczy: ten, na którym zrobiono najwięcej serii (remis → trudniejszy: wyższy, a przy odciążeniu niższy).
 * Serie podejrzane (literówka) się nie liczą. Null = same powtórzenia.
 */
export function workingKg(sets: SetRow[], counterweight = false): number | null {
  const count = new Map<number, number>()
  for (const s of doneSets(sets)) if (s.kg != null && s.reps !== null && s.flag !== 'suspect') count.set(s.kg, (count.get(s.kg) ?? 0) + 1)
  let best: number | null = null
  const harder = (a: number, b: number) => (counterweight ? a < b : a > b)
  for (const [kg, n] of count) if (best === null || n > count.get(best)! || (n === count.get(best)! && harder(kg, best))) best = kg
  return best
}

/**
 * Najwyższy zaliczony szczebel (1..n), 0 = poniżej pierwszego. Liczą się serie na ciężarze roboczym, bez podejrzanych
 * (usterka 4). Szczeble liczone po kolei od dołu — niezaliczony szczebel zatrzymuje (usterka 5).
 */
export function rungReached(ladder: { sets: number; reps: number }[], sets: SetRow[], counterweight = false): number {
  const kg = workingKg(sets, counterweight)
  const reps = doneSets(sets).filter((s) => (s.kg ?? null) === kg && s.reps !== null && s.flag !== 'suspect').map((s) => s.reps!)
  let pos = 0
  for (const [i, r] of ladder.entries()) {
    if (reps.filter((x) => x >= r.reps).length < r.sets) break
    pos = i + 1
  }
  return pos
}

/** Po tylu dniach bez ćwiczenia cel nie rośnie (status „przerwa”; P1 z researchu planów, jak `break_days` w starym silniku). */
export const BREAK_DAYS = 21

/** Pełne dni między dwiema datami ISO; null, gdy którejś brak (import bez daty). */
export function daysBetween(fromIso: string | null | undefined, toIso: string | null | undefined): number | null {
  if (!fromIso || !toIso) return null
  const d = (new Date(toIso).getTime() - new Date(fromIso).getTime()) / 86_400_000
  return Number.isFinite(d) ? Math.floor(d) : null
}

/**
 * Kontekst celu: odciążenie (kg = pomoc maszyny), dni od podstawy celu, adnotacja (np. pominięty deload),
 * historia podstaw od najnowszej (P3: stan reguły wyliczany z dziennika; brak = tylko `prev`).
 */
export interface TargetOpts { counterweight?: boolean; daysSince?: number | null; note?: string | null; history?: SetRow[][] }

export interface Target {
  reps: number
  /** Liczba serii szczebla celu (kratki: nie mniej niż tyle — usterka 9). */
  sets: number
  kg: number | null
  /** start: bez historii · hold: ten sam ciężar, następny szczebel · progress: +skok · top: góra bez skoku
   *  · break: przerwa dłuższa niż próg — bez wzrostu · fail: zadziałała reakcja na porażkę · stage: następny schemat (staged) */
  status: 'start' | 'hold' | 'progress' | 'top' | 'break' | 'fail' | 'stage'
  rule: 'ladder' | 'linear' | 'sum' | 'staged'
  why: string
  /** Prosta progresja: cel osobno dla każdej serii, np. [6, 5, 5]. Brak = każda seria `reps`. */
  perSet?: number[]
}

type Rung = { sets: number; reps: number }
const rungTxt = (r: Rung) => `${r.sets}×${r.reps}`

/** P6: do reguły liczą się serie robocze — bez rozgrzewki i dropów; back-off tylko, gdy nie ma innych. */
export function ruleSets(sets: SetRow[]): SetRow[] {
  const s = sets.filter((x) => x.kind !== 'warmup' && x.kind !== 'drop')
  const main = s.filter((x) => x.kind !== 'backoff')
  return doneSets(main).length ? main : s
}

/** Schematy reguły staged: „5x3+” → 5 serii po 3 (+ = AMRAP w ostatniej). */
export function parseStages(stages: string[] | null | undefined): Rung[] {
  return (stages ?? []).map((t) => parseRung(t.replace(/\+\s*$/, ''))).filter((x): x is Rung => !!x)
}

/** Etap ostatniej sesji: schemat o tej samej liczbie serii roboczych (inaczej najbliższy). */
function stageOf(stages: Rung[], sets: SetRow[], cw: boolean): number {
  const kg = workingKg(sets, cw)
  const n = doneSets(sets).filter((s) => (s.kg ?? null) === kg).length
  let best = 0
  stages.forEach((st, i) => { if (Math.abs(st.sets - n) < Math.abs(stages[best].sets - n)) best = i })
  return best
}

const roundTo = (kg: number, step: number, up: boolean) => {
  const v = kg / step
  return Math.max(0, (up ? Math.ceil(v - 1e-9) : Math.floor(v + 1e-9)) * step)
}

/**
 * Cel na dziś z reguły zapisanej w planie (trener.program/3). Typy:
 * ladder — PROG-001: zaliczony najwyższy szczebel → +skok i pierwszy szczebel, inaczej następny szczebel;
 * linear — sets × górna liczba powtórzeń; po `succNeeded` zaliczonych sesjach z rzędu +skok;
 * sum — suma powtórzeń na ciężarze roboczym ≥ `sumTarget` → +skok;
 * staged — schematy przy tym samym ciężarze; porażka → następny, po ostatnim → `onExhaust`.
 * Reakcja na porażkę (`fail`): porażka = sesja poniżej pierwszego szczebla na ciężarze roboczym, liczona z rzędu.
 * Null, gdy reguły nie ma (type none albo plan nie zna serii i przedziału) — wtedy kratki biorą wartości z ostatniej sesji.
 */
export function progressionTarget(mode: QuickMode | undefined, item: SlotPlan | null, prev: SetRow[] | null, opts: TargetOpts = {}): Target | null {
  const pr = item?.progression ?? null
  const type = pr?.type ?? 'ladder'
  if (type === 'none') return null
  const range = repsRange(item?.reps)
  const stages = type === 'staged' ? parseStages(pr?.stages) : []
  // schemat szczebli danej reguły
  const ladder: Rung[] =
    type === 'staged' ? stages
      : type === 'linear' ? (item?.sets && range ? [{ sets: item.sets, reps: range[1] }] : [])
        : type === 'sum' ? (item?.sets && pr?.sumTarget ? [{ sets: item.sets, reps: range ? range[0] : Math.ceil(pr.sumTarget / item.sets) }] : [])
          : ladderOf(item)
  if (!ladder.length || (type === 'staged' && ladder.length < 2)) return null
  const rule = type as Target['rule']
  const cw = mode !== 'assist' && !!opts.counterweight
  const tail = opts.note ? ` (${opts.note})` : ''
  const at_ = (kg: number | null) => (kg != null ? ` na ${fmtNum(kg)} kg${cw ? ' odciążenia' : ''}` : '')
  const hist = (opts.history ?? (prev ? [prev] : [])).map(ruleSets).filter((h) => doneSets(h).length)
  const planKg = loadKg(item?.load)
  const T = (r: Rung, kg: number | null, status: Target['status'], why: string, perSet?: number[]): Target =>
    ({ reps: perSet ? Math.max(...perSet) : r.reps, sets: r.sets, kg, status, rule, why: why + tail, ...(perSet ? { perSet } : {}) })
  // Prosta progresja (decyzja Pawła 28.12): przedział bez własnych szczebli → +1 powtórzenie na trening w jednej serii,
  // skok dopiero gdy wszystkie serie dojdą do góry, potem dół przedziału.
  const simple = type === 'ladder' && !(item?.ladder ?? []).some((x) => parseRung(x)) && !!range && !!item?.sets

  if (!hist.length) {
    return T(ladder[0], mode === 'assist' ? null : planKg, 'start', `pierwszy raz: ${rungTxt(ladder[0])}${planKg != null ? ` · ${fmtNum(planKg)} kg z planu` : ''}`,
      simple ? Array(item!.sets!).fill(range![0]) : undefined)
  }
  const last = hist[0]
  const kgOf = (s: SetRow[]) => (mode === 'assist' ? null : workingKg(s, cw))
  const kg = kgOf(last)
  const at = at_(kg)
  const step = item?.stepKg ?? null
  const up = (k: number) => (cw ? Math.max(0, k - step!) : k + step!)
  const how = step ? (cw ? `−${fmtNum(step)} kg odciążenia` : `+${fmtNum(step)} kg`) : ''
  const easier = (a: number, b: number) => (cw ? a > b : a < b)        // a lżejsze niż b
  const sumAt = (s: SetRow[]) => { const k = kgOf(s); return doneSets(s).filter((x) => (x.kg ?? null) === k && x.flag !== 'suspect').reduce((n, x) => n + (x.reps ?? 0), 0) }
  const stageIdx = type === 'staged' ? stageOf(stages, last, cw) : 0
  const pos = type === 'staged' ? 0 : rungReached(ladder, last, cw)

  // przerwa: bez wzrostu (P1)
  const brk = pr?.breakDays ?? BREAK_DAYS
  const ps = simple ? perSetOf(last, kg, item!.sets!, range!) : null
  if (ps && opts.daysSince != null && opts.daysSince > brk) {
    const base = ps.base.map((r) => Math.max(r, range![0]))
    return T(ladder[0], kg, 'break', `przerwa ${opts.daysSince} dni — bez wzrostu: ${base.join(', ')}${at} jak ostatnio`, base)
  }
  if (opts.daysSince != null && opts.daysSince > brk) {
    const r = type === 'staged' ? ladder[stageIdx] : ladder[Math.max(pos - 1, 0)]
    return T(r, kg, 'break', `przerwa ${opts.daysSince} dni — bez wzrostu: ${rungTxt(r)}${at} jak ostatnio`)
  }

  // reakcja (P2): wspólna dla fail i onExhaust
  const act = (a: { kind: string; pct?: number | null; roundKg?: number | null }, reason: string, normal: Rung): Target => {
    if (a.kind === 'back_to_prev' && kg != null) {
      const prevKg = hist.map(kgOf).find((k) => k != null && k !== kg && easier(k, kg))
      if (prevKg != null) return T(type === 'staged' ? ladder[0] : ladder[ladder.length - 1], prevKg, 'fail', `${reason} → wróć do ${fmtNum(prevKg)} kg${cw ? ' odciążenia' : ''} (reguła planu)`)
    }
    if (a.kind === 'minus_pct' && kg != null && a.pct) {
      const raw = cw ? kg * (1 + a.pct / 100) : kg * (1 - a.pct / 100)
      const next = roundTo(raw, a.roundKg ?? 2.5, cw)
      return T(ladder[0], next, 'fail', `${reason} → ${cw ? '+' : '−'}${fmtNum(a.pct)}%: ${fmtNum(next)} kg (reguła planu)`)
    }
    return T(normal, kg, 'fail', `${reason} — zostajesz${at} (reguła planu)`)
  }

  if (type === 'staged') {
    const st = stages[stageIdx]
    const ok = rungReached([st], last, cw) === 1
    if (ok) {
      if (kg != null && step) return T(st, up(kg), 'progress', `zaliczone ${rungTxt(st)}${at} → ${how}, ten sam schemat`)
      return T(st, kg, 'top', `zaliczone ${rungTxt(st)}${at}; wpisz skok w planie, żeby dokładać`)
    }
    if (stageIdx < stages.length - 1) return T(stages[stageIdx + 1], kg, 'stage', `niezaliczone ${rungTxt(st)}${at} → następny schemat ${rungTxt(stages[stageIdx + 1])}`)
    const ex = pr?.onExhaust
    return ex ? act(ex, `niezaliczony ostatni schemat ${rungTxt(st)}${at}`, stages[0]) : T(st, kg, 'hold', `niezaliczony ostatni schemat ${rungTxt(st)}${at} — zostajesz`)
  }

  // porażka z rzędu na tym samym ciężarze
  const failed = (s: SetRow[]) => rungReached([ladder[0]], s, cw) === 0
  let streak = 0
  for (const h of hist) { if (kgOf(h) !== kg || !failed(h)) break; streak++ }
  const normal = (() => {
    if (type === 'linear') return ladder[0]
    if (type === 'sum') return ladder[0]
    return pos === ladder.length ? ladder[ladder.length - 1] : ladder[pos]
  })()
  if (pr?.fail && streak >= pr.fail.after) return act(pr.fail.action, `${streak}× poniżej ${rungTxt(ladder[0])}${at}`, normal)

  if (type === 'linear') {
    const need = Math.max(1, pr?.succNeeded ?? 1)
    let ok = 0
    for (const h of hist) { if (kgOf(h) !== kg || rungReached(ladder, h, cw) !== 1) break; ok++ }
    if (ok >= need) {
      if (kg != null && step) return T(ladder[0], up(kg), 'progress', `zaliczone ${rungTxt(ladder[0])}${at}${need > 1 ? ` (${ok}× z rzędu)` : ''} → ${how}`)
      return T(ladder[0], kg, 'top', `zaliczone ${rungTxt(ladder[0])}${at}; wpisz skok w planie, żeby dokładać`)
    }
    return T(ladder[0], kg, 'hold', ok ? `zaliczone ${ok} z ${need}${at} → jeszcze raz ${rungTxt(ladder[0])}` : `niezaliczone ${rungTxt(ladder[0])}${at} → jeszcze raz`)
  }

  if (type === 'sum') {
    const target = pr!.sumTarget!
    const sum = sumAt(last)
    if (sum >= target) {
      if (kg != null && step) return T(ladder[0], up(kg), 'progress', `suma ${sum} ≥ ${target}${at} → ${how}`)
      return T(ladder[0], kg, 'top', `suma ${sum} ≥ ${target}${at}; wpisz skok w planie, żeby dokładać`)
    }
    const per = { sets: ladder[0].sets, reps: Math.ceil(target / ladder[0].sets) }
    return T(per, kg, 'hold', `suma ${sum} z ${target}${at} → cel ${rungTxt(per)}`)
  }

  if (ps) {
    const [lo, hi] = range!
    const was = `ostatnio ${ps.got.join(', ')}${at}`
    if (ps.got.every((r) => r >= hi)) {
      const low = Array(item!.sets!).fill(lo)
      if (kg != null && step && !(cw && kg <= 0)) return T(ladder[0], up(kg), 'progress', `${was} — wszystkie serie na górze → ${how}, od ${low.join(', ')}`, low)
      const hint = cw && kg != null && kg <= 0 ? 'bez odciążenia — czas na trudniejszy wariant'
        : item?.stepText ? `następny krok z planu: ${item.stepText}` : kg != null ? 'wpisz skok w planie, żeby dokładać' : 'czas na trudniejszy wariant'
      return T(ladder[ladder.length - 1], kg, 'top', `${was} — wszystkie serie na górze; ${hint}`, Array(item!.sets!).fill(hi))
    }
    if (ps.got.some((r) => r < lo)) {
      const goal = ps.base.map((r) => Math.max(r, lo))
      return T(ladder[0], kg, 'hold', `${was} → najpierw dół przedziału: ${goal.join(', ')}`, goal)
    }
    const add = Math.max(1, Math.round(pr?.repStep ?? 1))
    const weakest = Math.min(...ps.base)
    const plus = `+${add} ${repsWord(add)}`
    if (pr?.spread === 'all') {
      // wszystkie serie naraz, od najsłabszej: 5,5,5 → 6,6,6; żadna seria nie spada poniżej tego, co zrobiła
      const level = Math.min(weakest + add, hi)
      const goal = ps.base.map((r) => Math.max(r, level))
      return T(ladder[0], kg, 'hold', `${was} → ${plus} w każdej serii: ${goal.join(', ')}`, goal)
    }
    const goal = [...ps.base]
    const i = goal.indexOf(weakest)          // najsłabsza seria, od pierwszej: 5,5,5 → 6,5,5 → 6,6,5
    goal[i] = Math.min(goal[i] + add, hi)
    return T(ladder[0], kg, 'hold', `${was} → ${plus} w serii ${i + 1}: ${goal.join(', ')}`, goal)
  }

  // ladder (PROG-001)
  const lastTxt = pos ? `zaliczone ${rungTxt(ladder[pos - 1])}` : `poniżej ${rungTxt(ladder[0])}`
  if (pos === ladder.length) {
    if (kg != null && step) return T(ladder[0], up(kg), 'progress', `${lastTxt}${at} — góra drabinki → ${how}, od ${rungTxt(ladder[0])}`)
    const hint = item?.stepText ? `następny krok z planu: ${item.stepText}` : kg != null ? 'wpisz skok w planie, żeby dokładać' : 'czas na trudniejszy wariant'
    return T(ladder[ladder.length - 1], kg, 'top', `${lastTxt}${at} — góra drabinki; ${hint}`)
  }
  return T(ladder[pos], kg, 'hold', `${lastTxt}${at} → cel ${rungTxt(ladder[pos])}`)
}

/**
 * program/4: reguła planu dla pozycji bez własnej. Pozycja z własną regułą albo z rozpisanymi krokami (szczeblami)
 * zostaje przy swojej; skok planu tylko tam, gdzie pozycja nie ma własnego.
 */
export function withPlanRule<T extends Recipe>(r: T, def: PlanRuleDefault | null | undefined): T {
  if (!def || r.progression || (r.ladder ?? []).some((x) => parseRung(x))) return r
  return { ...r, progression: def.progression, stepKg: r.stepKg ?? def.stepKg ?? null }
}

export interface PreviewLine { label: string; text: string; jump?: boolean; end?: boolean }

/**
 * Podgląd dowolnej reguły w panelu progresji, liczony tym samym kodem co kratki na sali: kolejne treningi
 * przy założeniu, że każdy wychodzi. Do pierwszego skoku ciężaru (liniowa: trzech), góra bez skoku kończy podgląd.
 * Ciężar pokazany tylko, gdy plan go zna; inaczej skok jako „+2,5 kg”. Długi podgląd skrócony do początku i końca.
 */
export function rulePreview(item: SlotPlan, opts: { counterweight?: boolean; mode?: QuickMode } = {}): PreviewLine[] {
  const mode = opts.mode ?? 'weight'
  const cw = mode !== 'assist' && !!opts.counterweight
  const real = loadKg(item.load)
  const kgMode = mode === 'weight'
  const plain: SlotPlan = kgMode ? { ...item, load: String(real ?? (cw ? 40 : 100)) } : item
  const showKg = kgMode && real != null
  const step = item.stepKg ?? null
  const hist: SetRow[][] = []
  let t = progressionTarget(mode, plain, null, { counterweight: cw })
  if (!t) return []
  const reps = (x: Target) => (x.perSet ? x.perSet.join(', ') : `${x.sets} × ${x.reps}`) + (x.rule === 'sum' && item.progression?.sumTarget ? ` (razem ${item.progression.sumTarget})` : '')
  const out: PreviewLine[] = []
  let jumps = 0
  for (let n = 1; n <= 80; n++) {
    if (t.status === 'top') {
      out.push({ label: '', text: item.stepText ? `dalej: ${item.stepText}` : cw && (t.kg ?? 1) <= 0 ? 'bez odciążenia — czas na trudniejszy wariant' : 'góra — bez skoku zostajesz', end: true })
      break
    }
    const jump = t.status === 'progress'
    const kgTxt = showKg && t.kg != null ? ` × ${fmtNum(t.kg)} kg` : ''
    out.push({ label: `T${n}`, text: jump && !showKg && step ? `${cw ? '−' : '+'}${fmtNum(step)} kg: ${reps(t)}` : reps(t) + kgTxt, jump })
    if (jump && ++jumps >= (t.rule === 'linear' ? 3 : 1)) break
    const sets: SetRow[] = (t.perSet ?? Array(t.sets).fill(t.reps)).map((r) => ({ reps: r, kg: kgMode ? t!.kg : null }))
    hist.unshift(sets)
    const next = progressionTarget(mode, plain, sets, { counterweight: cw, history: hist })
    if (!next) break
    t = next
  }
  return out.length > 8 ? [...out.slice(0, 4), { label: '…', text: '…' }, ...out.slice(-2)] : out
}

/**
 * Cel zapisany przy wpisie przychodzi z drugiego urządzenia bez `perSet` (kontrakt niesie jedną liczbę).
 * Gdy cel policzony na miejscu jest tym samym celem (ta sama liczba, ciężar i status), bierze jego rozpisanie na serie.
 */
export function withPerSet<T extends Pick<Target, 'reps' | 'kg' | 'status'> & { perSet?: number[] }>(stored: T, calc: Target | null | undefined): T {
  if (stored.perSet || !calc?.perSet) return stored
  return calc.reps === stored.reps && calc.kg === stored.kg && calc.status === stored.status ? { ...stored, perSet: calc.perSet } : stored
}

/**
 * Powtórzenia ostatniej sesji seria po serii (na ciężarze roboczym, bez podejrzanych), przycięte do `n` serii z planu.
 * Brakująca seria = 0. `base` = przycięte do góry przedziału.
 */
function perSetOf(sets: SetRow[], kg: number | null, n: number, range: [number, number]): { got: number[]; base: number[] } {
  const work = doneSets(sets).filter((s) => s.flag !== 'suspect' && (kg == null || (s.kg ?? null) === kg)).map((s) => s.reps ?? 0)
  const got = Array.from({ length: n }, (_, i) => work[i] ?? 0)
  return { got, base: got.map((r) => Math.min(r, range[1])) }
}

/**
 * T1 — znak wodny serii nr idx. Gdy plan zna serie i przedział (albo drabinkę), to cel na dziś z reguły progresji
 * (buglog #2). Bez tego: powtórzenia z tej samej serii ostatniej sesji, bez historii — dół przedziału z planu.
 * Ciężar: z planu (gdy to liczba), inaczej z ostatniej sesji. Guma: ostatnia użyta, bez historii — z planu (T12).
 * Null, gdy nie ma skąd wziąć powtórzeń — wtedy kratkę trzeba wpisać ręcznie.
 */
export function watermark(mode: QuickMode | undefined, item: SlotPlan | null, prev: SetRow[] | null, idx: number, opts: TargetOpts & { target?: Target | null } = {}): SetRow | null {
  const done = prev ? doneSets(prev) : []
  const lastAssist = done[done.length - 1]?.assist || item?.load?.trim() || null
  // cel już policzony (albo zapisany przy wpisie — P3) ma pierwszeństwo
  const t = 'target' in opts ? opts.target ?? null : progressionTarget(mode, item, prev, opts)
  if (t) {
    const reps = t.perSet?.[Math.min(idx, t.perSet.length - 1)] ?? t.reps
    if (mode === 'assist') return { reps, kg: null, assist: lastAssist }
    return { reps, kg: t.kg ?? loadKg(item?.load) }
  }
  const p = done[idx] ?? done[done.length - 1] ?? null
  const low = item?.reps ? Number(item.reps.match(/\d+/)?.[0] ?? NaN) : NaN
  const reps = p ? p.reps : Number.isFinite(low) && low > 0 ? low : null
  if (reps == null) return null
  if (mode === 'assist') return { reps, kg: null, assist: lastAssist }
  return { reps, kg: loadKg(item?.load) ?? p?.kg ?? null }
}

/**
 * B12: kratka w trybie kg × powt. bez ciężaru bierze kilogramy z wcześniejszej serii tej sesji
 * (najbliższej przed nią, inaczej dowolnej wpisanej). Nic nie zapisuje — to tylko znak wodny.
 */
export function withTodayKg(wm: SetRow | null, mode: QuickMode | undefined, today: SetRow[], idx: number): SetRow | null {
  if (!wm || (mode ?? 'weight') !== 'weight' || wm.kg != null) return wm
  const done = today.map((s, i) => ({ s, i })).filter(({ s }) => doneSets([s]).length > 0 && s.kg != null)
  const near = [...done].reverse().find(({ i }) => i < idx) ?? done[0]
  return near ? { ...wm, kg: near.s.kg } : wm
}

/** B12: znak wodny w trybie kg × powt. bez kilogramów — stuknięcie otwiera wpis zamiast zapisywać. */
export function needsKg(mode: QuickMode | undefined, wm: SetRow | null): boolean {
  return (mode ?? 'weight') === 'weight' && !!wm && wm.kg == null
}

/** Ostatnio, seria po serii (buglog #3): „6 × 40 kg”, „8 · czerwona guma”, „12 powt.”, „45 s”. */
export function fmtSetLong(s: SetRow): string {
  if (s.reps === null && s.durationS) return fmtTime_(s)
  if (s.kg !== null) return `${s.reps} × ${fmtNum(s.kg)} kg`
  return s.assist ? `${s.reps} · ${s.assist}` : `${s.reps} powt.`
}

/** Ile kratek: tyle serii, ile w planie (bez planu — jak ostatnio), nie mniej niż szczebel celu (usterka 9) ani niż już wpisano. */
export function slotCount(planned: number | null | undefined, prevDone: number, sets: SetRow[], targetSets = 0): number {
  const warm = sets.filter((s) => s.kind === 'warmup').length      // P6: rozgrzewka nie zabiera kratki serii z planu
  return Math.max((planned ?? prevDone) + warm, targetSets + warm, sets.length, 1)
}

export function sameSet(a: SetRow | null | undefined, b: SetRow | null | undefined): boolean {
  if (!a || !b) return false
  return a.reps === b.reps && (a.kg ?? null) === (b.kg ?? null) && (a.assist ?? null) === (b.assist ?? null)
}

/** T11: mniej serii niż w planie, bez pominięcia ćwiczenia; pominięte serie się nie liczą. Null = kompletne albo nie dotyczy. */
export function incomplete(e: Pick<Entry, 'sets' | 'events' | 'mode'>, expected: number | null | undefined): { done: number; expected: number } | null {
  if (!expected || e.mode === 'text' || e.events.includes('Skip')) return null
  const done = doneSets(e.sets.filter((s) => s.kind !== 'warmup')).length     // P6: rozgrzewka nie jest serią z planu
  const skipped = e.sets.filter((s) => s.skipped).length
  return done > 0 && done + skipped < expected ? { done, expected } : null
}

/** „B” z „Dzień B” — krótka nazwa dnia na liście ostatnich sesji. */
export function dayShort(name: string): string {
  return name.replace(/^dzień\s+/i, '') || name
}

/** T5: plan na sali bez RIR i skoku — „3 × 4–8 · 110 kg”. */
export function planShort(it: { sets?: number | null; reps?: string | null; load?: string | null } | null | undefined): string {
  if (!it) return ''
  const head = `${it.sets ?? ''}${it.sets && it.reps ? ' × ' : ''}${it.reps ?? ''}`
  const load = it.load?.trim() ? (loadKg(it.load) !== null && !/kg/i.test(it.load) ? `${it.load.trim()} kg` : it.load.trim()) : ''
  return [head, load].filter(Boolean).join(' · ')
}
