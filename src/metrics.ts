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
  { id: 'wzrost', label: 'Wzrost', unit: 'cm', group: 'sklad', min: 120, max: 230, jump: 0.03 },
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

// ---------- miary liczone (F4.7): z pomiarów, nie zapisywane ----------

export interface Derived { id: 'bmi' | 'ffmi' | 'ffmi_norm'; label: string; value: number; from: string }

function latest(list: Measurement[], metric: string, upTo?: string): { value: number; date: string } | null {
  let hit: { value: number; date: string } | null = null
  for (const m of list) {
    if (upTo && m.date > upTo) continue
    const v = m.values.find((x) => x.metric === metric)
    if (v && (!hit || m.date >= hit.date)) hit = { value: v.value, date: m.date }
  }
  return hit
}

/**
 * BMI = waga / wzrost²; FFMI = waga × (1 − %tłuszczu) / wzrost²; znormalizowany = FFMI + 6,1 × (1,8 − wzrost).
 * Waga = najnowsza; wzrost i % tłuszczu = ostatnie do dnia tej wagi. Bez klasyfikacji — same liczby.
 */
export function derived(list: Measurement[]): Derived[] {
  const w = latest(list, 'waga')
  if (!w) return []
  const h = latest(list, 'wzrost', w.date) ?? latest(list, 'wzrost')
  if (!h) return []
  const m = h.value / 100
  const r1 = (x: number) => Math.round(x * 10) / 10
  const out: Derived[] = [{ id: 'bmi', label: 'BMI', value: r1(w.value / (m * m)), from: `waga ${fmtNum(w.value)} kg (${fmtDay(w.date)}), wzrost ${fmtNum(h.value)} cm` }]
  const bf = latest(list, 'tkanka_tluszczowa', w.date)
  if (bf) {
    const ffmi = (w.value * (1 - bf.value / 100)) / (m * m)
    const from = `waga ${fmtNum(w.value)} kg, tkanka tłuszczowa ${fmtNum(bf.value)}% (${fmtDay(bf.date)}), wzrost ${fmtNum(h.value)} cm`
    out.push({ id: 'ffmi', label: 'FFMI', value: r1(ffmi), from })
    out.push({ id: 'ffmi_norm', label: 'FFMI znormalizowany', value: r1(ffmi + 6.1 * (1.8 - m)), from: 'FFMI + 6,1 × (1,8 − wzrost w m)' })
  }
  return out
}

/** F4.3: wartości poza zakresem albo z dużym skokiem, liczone z całej historii (sygnał, nie blokada). */
export function suspects(list: Measurement[]): { m: Measurement; metric: string; value: number; reason: string }[] {
  const out: { m: Measurement; metric: string; value: number; reason: string }[] = []
  const prev = new Map<string, number>()
  for (const m of list) {
    for (const v of m.values) {
      const reason = checkValue(v.metric, v.value, prev.get(v.metric) ?? null)
      if (reason) out.push({ m, metric: v.metric, value: v.value, reason })
      prev.set(v.metric, v.value)
    }
  }
  return out
}
