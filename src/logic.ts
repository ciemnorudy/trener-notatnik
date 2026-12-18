import type { Entry, Session, SetRow } from './db'

/** Czyste funkcje: formatowanie, sygnały jakości danych. Bez bazy, łatwe do testów. */

export const LIMITS = {
  jump: 1.3,        // kg > 1,3 × poprzednio → sygnał (jak kwarantanna w starym parserze)
  maxReps: 50,
  maxKg: 300,
}

export const EVENTS = ['Skip', 'Deload', 'Zamiana', 'Ból / dyskomfort', 'Brak sprzętu'] as const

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

export function doneSets(sets: SetRow[]): SetRow[] {
  return sets.filter((s) => s.reps !== null && s.reps > 0)
}

/** Jedna seria: „5×107” · „8 (czerwona guma)” · „12”. */
export function fmtSet(s: SetRow): string {
  if (s.kg !== null) return `${s.reps}×${fmtNum(s.kg)}`
  return s.assist ? `${s.reps} (${s.assist})` : `${s.reps}`
}

/** „5/4/4 × 107” · „6/6/6 powt.” · „8/8/6 · czerwona guma” · „4×28, 6×26, 6×26” */
export function fmtSets(sets: SetRow[]): string {
  const done = doneSets(sets)
  if (!done.length) return ''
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
  const done = prev ? doneSets(prev).filter((s) => s.kg !== null) : []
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
  return sets.map((s, i) => {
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
