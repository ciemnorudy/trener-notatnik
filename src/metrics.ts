import type { MeasureValue, Measurement } from './db'
import { fmtNum, slug } from './logic'

/** Katalog miar ciała (parytet z zakładką „Pomiary”). Zakresy i skoki to sygnał literówki, nie blokada (M5). */
export interface Metric {
  id: string
  label: string
  unit: string
  group: 'sklad' | 'obwody' | 'inne'
  min?: number
  max?: number
  jump?: number                 // względna zmiana od poprzedniego pomiaru, powyżej której pytamy
}

export const METRICS: Metric[] = [
  { id: 'waga', label: 'Waga', unit: 'kg', group: 'sklad', min: 30, max: 250, jump: 0.06 },
  { id: 'tkanka_tluszczowa', label: 'Tkanka tłuszczowa', unit: '%', group: 'sklad', min: 3, max: 60, jump: 0.25 },
  { id: 'masa_miesniowa', label: 'Masa mięśniowa', unit: 'kg', group: 'sklad', min: 15, max: 120, jump: 0.08 },
  { id: 'tluszcz_trzewny', label: 'Tłuszcz trzewny', unit: 'poziom', group: 'sklad', min: 1, max: 30 },
  { id: 'pas', label: 'Pas (na wysokości pępka)', unit: 'cm', group: 'obwody', min: 40, max: 200, jump: 0.08 },
  { id: 'biodra', label: 'Biodra', unit: 'cm', group: 'obwody', min: 50, max: 200, jump: 0.08 },
  { id: 'klatka', label: 'Klatka piersiowa', unit: 'cm', group: 'obwody', min: 50, max: 200, jump: 0.08 },
  { id: 'ramie', label: 'Ramię (napięte)', unit: 'cm', group: 'obwody', min: 15, max: 70, jump: 0.1 },
  { id: 'przedramie', label: 'Przedramię', unit: 'cm', group: 'obwody', min: 15, max: 50, jump: 0.1 },
  { id: 'udo', label: 'Udo', unit: 'cm', group: 'obwody', min: 30, max: 100, jump: 0.1 },
  { id: 'lydka', label: 'Łydka', unit: 'cm', group: 'obwody', min: 20, max: 70, jump: 0.1 },
  { id: 'szyja', label: 'Szyja', unit: 'cm', group: 'obwody', min: 25, max: 60, jump: 0.1 },
]

export const GROUPS: { id: Metric['group']; label: string }[] = [
  { id: 'sklad', label: 'Skład ciała' }, { id: 'obwody', label: 'Obwody' }, { id: 'inne', label: 'Inne' },
]

export const PROTOCOL = 'Wagę i pas mierz rano, na czczo, po toalecie. Obwody zawsze w tym samym miejscu i tą samą taśmą.'

const byId = new Map(METRICS.map((m) => [m.id, m]))

/** Miara własna: id z prefiksem x_, nazwa i jednostka jadą w każdej wartości (M2). */
export function customId(label: string): string {
  return `x_${slug(label) || 'miara'}`
}

/** Katalog + miary własne spotkane w historii (kolejność: katalog, potem własne alfabetycznie). */
export function metricsIn(list: Measurement[]): Metric[] {
  const own = new Map<string, Metric>()
  for (const m of list) for (const v of m.values) {
    if (!byId.has(v.metric) && !own.has(v.metric)) own.set(v.metric, { id: v.metric, label: v.label || v.metric, unit: v.unit, group: 'inne' })
  }
  return [...METRICS, ...[...own.values()].sort((a, b) => a.label.localeCompare(b.label, 'pl'))]
}

export function metricOf(v: MeasureValue): Metric {
  return byId.get(v.metric) ?? { id: v.metric, label: v.label || v.metric, unit: v.unit, group: 'inne' }
}

/** Sygnał literówki: poza zakresem albo duży skok od poprzedniego pomiaru. null = w porządku. */
export function checkValue(metricId: string, value: number, prev: number | null): string | null {
  const m = byId.get(metricId)
  if (!m) return null
  if ((m.min !== undefined && value < m.min) || (m.max !== undefined && value > m.max)) {
    return `${fmtNum(value)} ${m.unit}? Zwykle ${fmtNum(m.min)}–${fmtNum(m.max)} ${m.unit}.`
  }
  if (prev && m.jump && Math.abs(value - prev) / prev > m.jump) return `${fmtNum(value)} ${m.unit}? Poprzednio ${fmtNum(prev)} ${m.unit}.`
  return null
}

/** Pierwszy, ostatni i zmiana dla każdej miary (parytet z kolumnami C–E arkusza). Lista rosnąco po dacie. */
export function summary(list: Measurement[]): { metric: Metric; first: number; last: number; firstDate: string; lastDate: string; n: number }[] {
  const out = []
  for (const metric of metricsIn(list)) {
    const vals = list.flatMap((m) => m.values.filter((v) => v.metric === metric.id).map((v) => ({ v: v.value, d: m.date })))
    if (!vals.length) continue
    out.push({ metric, first: vals[0].v, last: vals[vals.length - 1].v, firstDate: vals[0].d, lastDate: vals[vals.length - 1].d, n: vals.length })
  }
  return out
}

export function fmtDay(date: string, withYear = true): string {
  const [y, m, d] = date.split('-')
  return withYear ? `${d}.${m}.${y}` : `${d}.${m}`
}

export function today(): string {
  const n = new Date()
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`
}
