import type { Entry, Session } from './db'
import { doneSets, e1rm } from './logic'

/**
 * T19: rozpiska dojścia do 1RM na żądanie. Jedyny wyjątek od zasady „bez podpowiedzi ciężarów”:
 * pokazuje się tylko po świadomym otwarciu, liczy z historii i niczego nie zapisuje.
 */

export interface MaxBase {
  value: number            // szacowane 1RM, kg
  reps: number
  kg: number
  session: Session
  ageDays: number | null   // ile dni temu (null = data nieznana)
}

export interface MaxStep {
  n: number
  kind: 'warmup' | 'attempt' | 'optional'
  pct: number
  kg: number
  reps: number
  rest: string
}

/** Ile ostatnich sesji ćwiczenia bierzemy pod uwagę: świeża forma, nie rekord sprzed roku. */
export const BASE_SESSIONS = 3
/** Powyżej tylu powtórzeń wzór Epleya mocno się rozjeżdża — takie serie bierzemy tylko, gdy nie ma innych. */
export const MAX_GOOD_REPS = 10

/** Najlepsza seria z ostatnich sesji (od najnowszej) jako baza; serie do 10 powt. mają pierwszeństwo. */
export function maxBase(rows: { entry: Entry; session: Session }[], nowMs = Date.now()): MaxBase | null {
  const recent = [...rows]
    .filter((r) => r.entry.mode !== 'text')
    .sort((a, b) => b.session.sortKey - a.session.sortKey)
    .filter((r) => doneSets(r.entry.sets).some((s) => (s.kg ?? 0) > 0 && (s.reps ?? 0) > 0))
    .slice(0, BASE_SESSIONS)
  const cands = recent.flatMap(({ entry, session }) =>
    doneSets(entry.sets)
      .filter((s) => (s.kg ?? 0) > 0 && (s.reps ?? 0) > 0)
      .map((s) => ({ reps: s.reps!, kg: s.kg!, value: e1rm(s.reps!, s.kg!), session })))
  if (!cands.length) return null
  const good = cands.filter((c) => c.reps <= MAX_GOOD_REPS)
  const best = (good.length ? good : cands).reduce((a, b) => (b.value > a.value ? b : a))
  const at = best.session.startedAt ? Date.parse(best.session.startedAt) : NaN
  return {
    value: Math.round(best.value * 10) / 10,
    reps: best.reps,
    kg: best.kg,
    session: best.session,
    ageDays: Number.isFinite(at) ? Math.floor((nowMs - at) / 86_400_000) : null,
  }
}

/**
 * Typowe dojście do maksimum: rozgrzewka malejącymi powtórzeniami (50–90%), potem próby pojedyncze.
 * Trzecia próba (nad szacunkiem) tylko wtedy, gdy druga poszła gładko.
 */
const LADDER: { kind: MaxStep['kind']; pct: number; reps: number; rest: string }[] = [
  { kind: 'warmup', pct: 50, reps: 5, rest: '1–2 min' },
  { kind: 'warmup', pct: 65, reps: 3, rest: '1–2 min' },
  { kind: 'warmup', pct: 75, reps: 2, rest: '2 min' },
  { kind: 'warmup', pct: 85, reps: 1, rest: '2–3 min' },
  { kind: 'warmup', pct: 90, reps: 1, rest: '3 min' },
  { kind: 'attempt', pct: 95, reps: 1, rest: '3–5 min' },
  { kind: 'attempt', pct: 100, reps: 1, rest: '3–5 min' },
  { kind: 'optional', pct: 102.5, reps: 1, rest: '' },
]

/** Ciężary zaokrąglone do kroku obciążenia; każdy kolejny co najmniej o krok cięższy. */
export function maxPlan(oneRm: number, step = 2.5): MaxStep[] {
  const out: MaxStep[] = []
  for (const [i, l] of LADDER.entries()) {
    let kg = Math.round((oneRm * l.pct) / 100 / step) * step
    const prev = out[out.length - 1]
    if (prev && kg <= prev.kg) kg = prev.kg + step
    out.push({ n: i + 1, kind: l.kind, pct: l.pct, kg: Math.round(kg * 100) / 100, reps: l.reps, rest: l.rest })
  }
  return out
}
