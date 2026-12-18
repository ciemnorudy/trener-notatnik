import type { Measurement, Phase, PhaseStatus, PhaseType } from './db'
import { fmtNum } from './logic'

/** Fazy: etykiety, ściąga wytycznych (F3) i wynik liczony z pomiarów (F1, F7). Nic tu nie zapisuje. */

export const PHASE_TYPES: { id: PhaseType; label: string }[] = [
  { id: 'bulk', label: 'Masa' },
  { id: 'lean_bulk', label: 'Lean bulk' },
  { id: 'cut', label: 'Redukcja' },
  { id: 'maintenance', label: 'Utrzymanie' },
  { id: 'break', label: 'Przerwa' },
]

export const STATUSES: { id: PhaseStatus; label: string }[] = [
  { id: 'planned', label: 'Planowana' },
  { id: 'ongoing', label: 'Trwa' },
  { id: 'done', label: 'Zakończona' },
]

export const typeLabel = (t: PhaseType) => PHASE_TYPES.find((x) => x.id === t)?.label ?? t
export const statusLabel = (s: PhaseStatus) => STATUSES.find((x) => x.id === s)?.label ?? s

/** F8: blok treningowy wynika z typu fazy. */
export function block(t: PhaseType): string | null {
  if (t === 'bulk' || t === 'lean_bulk') return 'MASA'
  if (t === 'cut') return 'REDUKCJA'
  if (t === 'maintenance') return 'REDUKCJA (mniej serii)'
  return null
}

/** F3: ściąga z arkusza — tekst do przeczytania, nic nie jest z niej liczone. */
export const GUIDELINES: Partial<Record<PhaseType, { kcal: string; protein: string; fat: string; pace: string; activity: string }>> = {
  bulk: { kcal: '+300–500 kcal', protein: '1,6–2,2 g/kg', fat: '0,8–1,0 g/kg', pace: '+0,25–0,5% masy/tydz.', activity: '6–8 tys. kroków, kardio 1–2× 20–30 min' },
  lean_bulk: { kcal: '+100–250 kcal', protein: '1,8–2,2 g/kg', fat: '0,8–1,0 g/kg', pace: '+0,1–0,25% masy/tydz.', activity: '7–9 tys. kroków, kardio 2× 20–30 min' },
  maintenance: { kcal: '≈ zapotrzebowanie', protein: '1,6–2,0 g/kg', fat: '0,8–1,0 g/kg', pace: '±0,2 kg/tydz.', activity: '7–9 tys. kroków' },
  cut: { kcal: '−300–500 kcal', protein: '2,0–2,4 g/kg', fat: '0,7–1,0 g/kg', pace: '−0,5–1% masy/tydz.', activity: '8–10 tys. kroków, kardio 2–3× 20–40 min w strefie 2' },
}
export const CORRECTION = '2 tygodnie poza widełkami tempa → ±100–200 kcal albo więcej kroków. Wagę oceniać ze średniej, redukcję także po pasie.'

const DAY = 86_400_000
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY)

/** Tygodnie fazy: (koniec albo dziś − start) / 7, jedno miejsce po przecinku. Planowana bez startu albo w przyszłości → null. */
export function weeks(p: Phase, today: string): number | null {
  if (!p.start) return null
  const to = p.end ?? (p.status === 'done' ? null : today)
  if (!to) return null
  const d = days(p.start, to)
  return d < 0 ? null : Math.round((d / 7) * 10) / 10
}

export interface Point { value: number; date: string }

function series(list: Measurement[], metric: string): Point[] {
  return list.flatMap((m) => m.values.filter((v) => v.metric === metric).map((v) => ({ value: v.value, date: m.date })))
    .sort((a, b) => a.date.localeCompare(b.date))
}

/** Ostatni pomiar z dnia `date` lub wcześniej (MATCH typu 1 z arkusza). */
export function valueAt(list: Measurement[], metric: string, date: string): Point | null {
  let hit: Point | null = null
  for (const p of series(list, metric)) if (p.date <= date) hit = p
  return hit
}

export interface Result { metric: string; start: Point; end: Point; change: number; perWeek: number | null }

/** F7: wynik fazy dla jednej miary. Null, gdy brak dwóch różnych pomiarów. */
export function result(p: Phase, list: Measurement[], metric: string): Result | null {
  if (!p.start || p.status === 'planned') return null
  const all = series(list, metric)
  const start = valueAt(list, metric, p.start) ?? all.find((x) => x.date > p.start! && days(p.start!, x.date) <= 7) ?? null
  if (!start) return null
  const end = p.status === 'ongoing' || !p.end ? all.filter((x) => x.date >= start.date).at(-1) ?? null : valueAt(list, metric, p.end)
  if (!end || end.date <= start.date) return null
  const span = days(start.date, end.date)
  const change = Math.round((end.value - start.value) * 100) / 100
  return { metric, start, end, change, perWeek: span >= 7 ? Math.round((change / (span / 7)) * 100) / 100 : null }
}

export const RESULT_METRICS = [
  { id: 'waga', label: 'Waga', unit: 'kg' },
  { id: 'pas', label: 'Pas', unit: 'cm' },
  { id: 'tkanka_tluszczowa', label: 'Tkanka tłuszczowa', unit: '%' },
]

/** Minuty kardio na tydzień w ekwiwalencie umiarkowanym (minuta intensywna ×2), jak w arkuszu. */
export function cardioWeekly(p: Phase): number | null {
  if (p.cardioPerWeek == null || p.cardioMin == null) return null
  return p.cardioPerWeek * p.cardioMin * (p.cardioIntensity === 'vigorous' ? 2 : 1)
}

/** Zdanie aktywności z panelu „Teraz”: „9000 kroków, 3× siłownia, 2× kardio (60 min/tydz.)”. */
export function activityLine(p: Phase): string {
  const parts: string[] = []
  if (p.steps != null) parts.push(`${p.steps.toLocaleString('pl-PL')} kroków`)
  if (p.strengthPerWeek != null) parts.push(`${fmtNum(p.strengthPerWeek)}× siłownia`)
  if (p.cardioPerWeek != null) {
    const w = cardioWeekly(p)
    parts.push(`${fmtNum(p.cardioPerWeek)}× kardio${w != null ? ` (${fmtNum(w)} min/tydz.)` : ''}`)
  }
  if (p.otherActivity) parts.push(p.otherActivity)
  return parts.join(', ')
}

export function macroLine(p: Phase): string | null {
  if (p.protein == null && p.fat == null && p.carbs == null) return null
  const g = (v: number | null) => (v == null ? '–' : fmtNum(v))
  return `B ${g(p.protein)} / T ${g(p.fat)} / W ${g(p.carbs)} g`
}

/** Puste pola, które arkusz podświetla, dopóki faza się nie skończyła. Przerwa nie wymaga ram żywienia ani tempa. */
export function missing(p: Phase): string[] {
  if (p.status === 'done') return []
  const out: string[] = []
  if (!p.start) out.push('data startu')
  if (p.type !== 'break') {
    if (p.kcal == null) out.push('kcal')
    if (p.protein == null || p.fat == null || p.carbs == null) out.push('makro')
    if (p.paceTarget == null) out.push('plan tempa')
  }
  if (p.steps == null && p.strengthPerWeek == null && p.cardioPerWeek == null) out.push('aktywność')
  return out
}

/** Kolejność listy: trwająca, planowane (po starcie), potem zakończone od najnowszej. */
export function ordered(list: Phase[]): Phase[] {
  const rank = { ongoing: 0, planned: 1, done: 2 } as const
  return [...list].sort((a, b) => rank[a.status] - rank[b.status]
    || (a.status === 'planned' ? (a.start ?? '9999').localeCompare(b.start ?? '9999') : (b.start ?? '').localeCompare(a.start ?? ''))
    || a.createdAt.localeCompare(b.createdAt))
}

export function signed(v: number, unit: string): string {
  return `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmtNum(Math.abs(v))} ${unit}`
}

/** F2.2: kolejne ramy żywienia i tempa — tylko zapisy, w których coś z nich się zmieniło. */
export interface FrameRow { at: string; kcal: number | null; protein: number | null; fat: number | null; carbs: number | null; paceTarget: number | null }
export function nutritionTimeline(rows: FrameRow[]): FrameRow[] {
  const key = (r: FrameRow) => JSON.stringify([r.kcal, r.protein, r.fat, r.carbs, r.paceTarget])
  const out: FrameRow[] = []
  for (const r of [...rows].sort((a, b) => a.at.localeCompare(b.at))) if (!out.length || key(out[out.length - 1]) !== key(r)) out.push(r)
  return out
}
