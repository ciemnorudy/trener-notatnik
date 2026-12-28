import type { Entry, Exercise, ExerciseMode, PlanDay, PlanItem } from './db'
import { doneSets } from './logic'

/**
 * Pierwsza konfiguracja (docs/ux-konfiguracja): logika bez bazy i bez ekranu.
 * Liczy kod, nie model; nic tu nie podpowiada ciężarów.
 */

// ---------- sposób zapisu (B9, B13, W4) ----------

export const MODE_OPTIONS: { id: ExerciseMode; label: string; help: string }[] = [
  { id: 'weight', label: 'kg × powt.', help: 'Wpisujesz ciężar i powtórzenia.' },
  { id: 'bodyweight', label: 'masa ciała', help: 'Same powtórzenia. Kg tylko, gdy dokładasz obciążenie.' },
  { id: 'assist', label: 'z gumą', help: 'Powtórzenia i nazwa gumy zamiast kg.' },
]
export const modeShort = (m?: ExerciseMode) => MODE_OPTIONS.find((x) => x.id === (m ?? 'weight'))!.label

// ---------- nazwy ćwiczeń (B7, decyzja D3) ----------

/** Nazwa do porównań: małe litery, bez polskich znaków i nadmiarowych spacji. */
export function foldName(s: string): string {
  return s.toLowerCase().replace(/ł/g, 'l').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
}

/** Odległość edycyjna (Levenshtein) z wczesnym wyjściem powyżej `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      best = Math.min(best, cur[j])
    }
    if (best > max) return max + 1
    prev = cur
  }
  return prev[b.length]
}

/**
 * Ćwiczenie z biblioteki, które wygląda na tę samą nazwę wpisaną inaczej: inne wielkie litery, brak polskich znaków,
 * jedna litera różnicy (dla nazw od 5 znaków). Null, gdy nazwa jest identyczna (to samo ćwiczenie) albo nic nie pasuje.
 */
export function similarExercise(name: string, list: Pick<Exercise, 'id' | 'name' | 'aliases' | 'archivedAt'>[]): Pick<Exercise, 'id' | 'name'> | null {
  const raw = name.trim().replace(/\s+/g, ' ').toLowerCase()
  const f = foldName(name)
  if (!f) return null
  if (list.some((e) => e.name.toLowerCase() === raw || (e.aliases ?? []).some((a) => a.toLowerCase() === raw))) return null
  let hit: { e: Pick<Exercise, 'id' | 'name'>; d: number } | null = null
  for (const e of list) {
    for (const n of [e.name, ...(e.aliases ?? [])]) {
      const g = foldName(n)
      const d = g === f ? 0 : f.length >= 5 && g.length >= 5 ? distance(f, g, 1) : 2
      if (d <= 1 && (!hit || d < hit.d || (d === hit.d && !e.archivedAt))) hit = { e: { id: e.id, name: e.name }, d }
    }
  }
  return hit?.e ?? null
}

/** D3: krótka lista nazw na start — same nazwy i sposób zapisu, bez planów, serii i ciężarów. */
export const STARTER: { name: string; mode: ExerciseMode }[] = [
  { name: 'Przysiad ze sztangą', mode: 'weight' },
  { name: 'Martwy ciąg', mode: 'weight' },
  { name: 'Martwy ciąg rumuński', mode: 'weight' },
  { name: 'Wyciskanie sztangi leżąc', mode: 'weight' },
  { name: 'Wyciskanie hantli na skosie', mode: 'weight' },
  { name: 'Wyciskanie żołnierskie', mode: 'weight' },
  { name: 'Wiosłowanie sztangą', mode: 'weight' },
  { name: 'Wiosłowanie hantlem', mode: 'weight' },
  { name: 'Ściąganie drążka wyciągu', mode: 'weight' },
  { name: 'Podciąganie', mode: 'bodyweight' },
  { name: 'Podciąganie z gumą', mode: 'assist' },
  { name: 'Pompki', mode: 'bodyweight' },
  { name: 'Pompki na poręczach', mode: 'bodyweight' },
  { name: 'Wykroki', mode: 'weight' },
  { name: 'Hip thrust', mode: 'weight' },
  { name: 'Prasa nożna', mode: 'weight' },
  { name: 'Prostowanie nóg na maszynie', mode: 'weight' },
  { name: 'Uginanie nóg na maszynie', mode: 'weight' },
  { name: 'Wspięcia na palce', mode: 'weight' },
  { name: 'Uginanie ramion ze sztangą', mode: 'weight' },
  { name: 'Prostowanie ramion na wyciągu', mode: 'weight' },
  { name: 'Wznosy bokiem', mode: 'weight' },
  { name: 'Face pull', mode: 'weight' },
  { name: 'Plank', mode: 'bodyweight' },
  { name: 'Allahy', mode: 'weight' },
]

/** Podpowiedzi z listy startowej pasujące do wpisu (bez tych, które już są w bibliotece lub w treningu). */
export function starterMatches(query: string, taken: string[], limit = 5): { name: string; mode: ExerciseMode }[] {
  const q = foldName(query)
  if (q.length < 2) return []
  const have = new Set(taken.map(foldName))
  return STARTER.filter((s) => !have.has(foldName(s.name)) && foldName(s.name).includes(q)).slice(0, limit)
}

// ---------- plan gotowy (B8, B11, W4) ----------

/** Pozycje bez recepty (bez serii albo przedziału powtórzeń) — na sali nie będzie dla nich podpowiedzi. */
export function planGaps(days: PlanDay[]): { day: string; exerciseId: string }[] {
  return days.flatMap((d) => d.items.filter((i) => !i.sets || !i.reps?.trim()).map((i) => ({ day: d.name, exerciseId: i.exerciseId })))
}

// ---------- kreator planu (stepper „Start”, kroki 3–5) ----------

export interface DraftItem { name: string; mode: ExerciseMode; sets: string; reps: string; load: string }
export interface SetupDraft {
  step: number                // 2..6 (krok 1 to konto, poza aplikacją)
  dayIdx: number              // kroki 4–5 powtarzają się dla każdego treningu
  name: string
  days: { name: string; items: DraftItem[] }[]
}

export const SETUP_STEPS = 6
export const newDraft = (): SetupDraft => ({ step: 2, dayIdx: 0, name: 'Mój plan', days: [{ name: 'A', items: [] }, { name: 'B', items: [] }] })

/** Nazwy treningów: „A / B”, „A / B / C” albo własne (pola tekstowe). */
export function daysFor(kind: 'AB' | 'ABC', cur: SetupDraft['days']): SetupDraft['days'] {
  const names = kind === 'AB' ? ['A', 'B'] : ['A', 'B', 'C']
  return names.map((n, i) => ({ name: n, items: cur[i]?.items ?? [] }))
}

/** Błąd kroku 3 (nazwy treningów) albo null. */
export function daysError(days: SetupDraft['days']): string | null {
  if (!days.length) return 'Plan potrzebuje co najmniej jednego treningu.'
  if (days.some((d) => !d.name.trim())) return 'Każdy trening potrzebuje nazwy, np. A albo „Push”.'
  if (new Set(days.map((d) => d.name.trim().toLowerCase())).size !== days.length) return 'Nazwy treningów muszą się różnić.'
  return null
}

/** Liczba serii z pola („3”, „ 3 ”); puste albo nie-liczba → null. */
const setsOf = (t: string) => { const n = Number(t.trim()); return Number.isInteger(n) && n > 0 && n < 100 ? n : null }
/** Przedział „8-10”, „8 – 10” → „8–10” (jak w edytorze planu); jedna liczba zostaje. */
export function cleanReps(t: string): string | null {
  const s = t.trim()
  if (!s) return null
  const r = s.match(/^(\d+)\s*[-–—]\s*(\d+)$/)
  return r ? `${r[1]}–${r[2]}` : s
}

/** Pozycje planu z wierszy szkicu (exerciseId z mapy nazwa → id). Obciążenie dla „masa ciała” nie jest zapisywane. */
export function draftItems(items: DraftItem[], idOf: (name: string) => string): PlanItem[] {
  return items.map((it) => ({
    exerciseId: idOf(it.name),
    sets: setsOf(it.sets),
    reps: cleanReps(it.reps),
    load: it.mode === 'bodyweight' ? null : it.load.trim() || null,
  }))
}

// ---------- po sesji: przenieść do planu? (B14, W5, decyzja D5) ----------

export interface PlanDiff {
  kind: 'add' | 'swap' | 'sets'
  exerciseId: string          // ćwiczenie z sesji
  name: string
  replaces?: string           // przy zamianie: exerciseId z planu
  replacesName?: string
  from?: number               // przy liczbie serii: serie w planie…
  to?: number                 // …i serie zrobione w sesji
}

/**
 * Różnice sesji z planem dnia, które można przenieść do planu: ćwiczenie dodane w trakcie (z wynikiem),
 * zamiana ćwiczenia z planu na inne i inna liczba zrobionych serii niż w planie (tylko gdy plan ją podaje).
 * Alternatywy zapisane w planie nie są różnicą.
 */
export function sessionPlanDiff(entries: Entry[], items: PlanItem[], nameOf: (id: string) => string): PlanDiff[] {
  const inPlan = (id: string) => items.some((i) => i.exerciseId === id || (i.alternatives ?? []).some((a) => a.exerciseId === id))
  const out: PlanDiff[] = []
  for (const e of entries) {
    if (e.deletedAt || inPlan(e.exerciseId)) continue
    const has = doneSets(e.sets).length > 0 || (e.mode === 'text' && !!e.text?.trim())
    if (!has) continue
    const from = e.swappedFrom ? items.find((i) => foldName(nameOf(i.exerciseId)) === foldName(e.swappedFrom!)) : undefined
    if (from) out.push({ kind: 'swap', exerciseId: e.exerciseId, name: nameOf(e.exerciseId), replaces: from.exerciseId, replacesName: nameOf(from.exerciseId) })
    else if (!out.some((d) => d.exerciseId === e.exerciseId)) out.push({ kind: 'add', exerciseId: e.exerciseId, name: nameOf(e.exerciseId) })
  }
  for (const it of items) {
    if (!it.sets || it.sets < 1) continue
    const done = entries.filter((e) => !e.deletedAt && e.exerciseId === it.exerciseId).reduce((n, e) => n + doneSets(e.sets).length, 0)
    if (done > 0 && done !== it.sets) out.push({ kind: 'sets', exerciseId: it.exerciseId, name: nameOf(it.exerciseId), from: it.sets, to: done })
  }
  return out
}

/** Odmiana po liczbie: plural(1, 'seria', 'serie', 'serii') = „seria”, 3 → „serie”, 5 → „serii”. */
export function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10, dd = n % 100
  return n === 1 ? one : d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? few : many
}

/** „1 seria”, „3 serie”, „5 serii”. */
export const seriesWord = (n: number) => plural(n, 'seria', 'serie', 'serii')

/** Komunikat po wczytaniu kopii danych (Ustawienia i stepper „Start”). */
export function importSummary(c: { sessions: number; entries: number; plans: number; measurements: number; phases: number }): string {
  const z = (n: number, a: string, b: string, cc: string) => `${n} ${plural(n, a, b, cc)}`
  return `Wczytano: ${z(c.sessions, 'sesja', 'sesje', 'sesji')}, ${z(c.entries, 'ćwiczenie', 'ćwiczenia', 'ćwiczeń')}, `
    + `${z(c.plans, 'plan', 'plany', 'planów')}${c.measurements ? `, ${z(c.measurements, 'pomiar', 'pomiary', 'pomiarów')}` : ''}`
    + `${c.phases ? `, ${z(c.phases, 'faza', 'fazy', 'faz')}` : ''}`
}

/** Nowe pozycje dnia po przyjęciu wybranych różnic. Zamiana zachowuje receptę pozycji z planu. */
export function applyDiffs(items: PlanItem[], picks: PlanDiff[]): PlanItem[] {
  let next = items.map((i) => ({ ...i }))
  for (const p of picks) {
    if (p.kind === 'swap' && p.replaces) next = next.map((i) => (i.exerciseId === p.replaces ? { ...i, exerciseId: p.exerciseId, variant: null, alternatives: (i.alternatives ?? []).filter((a) => a.exerciseId !== p.exerciseId) } : i))
    else if (p.kind === 'add' && !next.some((i) => i.exerciseId === p.exerciseId)) next.push({ exerciseId: p.exerciseId, sets: null, reps: null })
    else if (p.kind === 'sets' && p.to) next = next.map((i) => (i.exerciseId === p.exerciseId ? { ...i, sets: p.to } : i))
  }
  return next
}

// ---------- faza (B20) ----------

/** Status nowej fazy wynika z daty startu: dziś lub wcześniej = trwa, później = planowana. */
export function phaseStatusFor(start: string, today: string): 'ongoing' | 'planned' {
  return start && start > today ? 'planned' : 'ongoing'
}

// ---------- konto i instalacja (B1, B2, B3, B24) ----------

export type InstallKind = 'installed' | 'ios' | 'android' | 'inapp' | 'desktop'

/** Gdzie jest użytkownik: aplikacja z ikony, Safari na iPhonie, Chrome na Androidzie, przeglądarka komunikatora, komputer. */
export function installKind(ua: string, standalone: boolean): InstallKind {
  if (standalone) return 'installed'
  if (/FBAN|FBAV|Instagram|Messenger|WhatsApp|Line\/|; wv\)/i.test(ua)) return 'inapp'
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios'
  if (/Android/i.test(ua)) return 'android'
  return 'desktop'
}

/** Link „załóż konto”: #/konto?nowe otwiera od razu „Nowe konto”. Stare linki z kodem (#/konto?kod=…) działają tak samo. */
export function signupFromHash(hash: string): boolean {
  const q = hash.split('?')[1]
  if (!q) return false
  const p = new URLSearchParams(q)
  return p.has('nowe') || p.has('kod')
}

export function passwordError(pass: string): string | null {
  return pass && pass.length < 8 ? 'Hasło musi mieć co najmniej 8 znaków.' : null
}

export function repeatError(pass: string, pass2: string): string | null {
  return pass2 && pass !== pass2 ? 'Hasła się różnią. Wpisz to samo hasło jeszcze raz.' : null
}
