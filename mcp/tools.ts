import {
  fromContractMeasurementDoc, fromContractPhaseDoc, fromContractSession,
  type ContractMeasurementDoc, type ContractPhaseDoc, type ContractProgram, type ContractSession,
} from '../src/contract'
import type { Entry, Measurement, Phase, Session } from '../src/db'
import { doneSets, entryValue, fmtNum, fmtSet, sessionLabel } from '../src/logic'
import { METRICS, checkValue, derived, fmtDay, metricOf, today } from '../src/metrics'
import { macroLine, missing, ordered, RESULT_METRICS, result, signed, statusLabel, typeLabel, weeks } from '../src/phases'
import { DEVICE, type Store } from './store'

/** Logika narzędzi agenta (A1–A6): czyste funkcje nad Store, wynik = tekst dla modelu. Liczby liczy kod (A6). */

const norm = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim()

type Loaded = { session: Session; entries: Entry[]; doc: ContractSession }

async function loadSessions(store: Store): Promise<Loaded[]> {
  return (await store.sessions())
    .filter((d) => (d.status ?? 'active') === 'active')
    .map((doc) => ({ ...fromContractSession(doc, { planId: null, dayId: null }), doc }))
    .sort((a, b) => b.session.sortKey - a.session.sortKey)
}

const measurementsOf = async (store: Store): Promise<Measurement[]> =>
  (await store.measurements()).filter((d) => d.status === 'active').map((d) => fromContractMeasurementDoc(d, undefined))
    .sort((a, b) => a.date.localeCompare(b.date))

const phasesOf = async (store: Store): Promise<Phase[]> =>
  (await store.phases()).filter((d) => d.status !== 'deleted').map((d) => fromContractPhaseDoc(d, undefined))

function entryLine(e: Entry): string {
  const what = e.mode === 'text' ? (e.text ?? '') : e.events.includes('Skip') && !doneSets(e.sets).length ? 'pominięte'
    : e.sets.map((s) => (s.skipped ? 'pominięta' : fmtSet(s))).filter(Boolean).join(', ')
  const extra = [e.variant ? `wariant: ${e.variant}` : '', e.swappedFrom ? `zamiast: ${e.swappedFrom}` : '',
    e.events.filter((x) => x !== 'Skip').join(', '), e.note.trim()].filter(Boolean).join(' · ')
  return `- ${e.nameSnapshot ?? e.exerciseId}: ${what || '—'}${extra ? ` (${extra})` : ''}`
}

function sessionHead(l: Loaded): string {
  const s = l.session
  const date = s.startedAt ? sessionLabel(s) : `${sessionLabel(s)} (data przybliżona)`
  return `${date} · dzień ${s.dayName} · id ${s.id}`
}

/** Plan aktywny = najnowsza wersja programu ze statusem active (najświeższa, gdy jest kilka). */
function activePlan(all: ContractProgram[]): ContractProgram | null {
  const latest = new Map<string, ContractProgram>()
  for (const p of all) if ((latest.get(p.id)?.rev ?? 0) < p.rev) latest.set(p.id, p)
  return [...latest.values()].filter((p) => p.status === 'active').sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0] ?? null
}

function planText(p: ContractProgram): string {
  const lines = [`Plan „${p.name}” (wersja ${p.rev}, od ${p.active_from ?? '—'})`]
  if (p.description) lines.push(p.description)
  for (const d of p.days) {
    lines.push(`Dzień ${d.label}:`)
    for (const it of d.exercises) {
      const r = it.prescription
      const pres = r ? [r.sets != null ? `${r.sets} ×` : '', r.text ?? '', r.load ? `· ${r.load}` : '', r.rir ? `· RIR ${r.rir}` : '',
        r.step_kg != null ? `· skok ${fmtNum(r.step_kg)} kg` : r.step_text ? `· skok ${r.step_text}` : ''].filter(Boolean).join(' ') : ''
      const alt = it.alternatives?.length ? ` · alternatywy: ${it.alternatives.map((a) => a.name).join(', ')}` : ''
      lines.push(`- ${it.name}${it.default_variant ? ` (${it.default_variant})` : ''}: ${pres || 'bez recepty'}${alt}${it.note ? ` · ${it.note}` : ''}`)
    }
  }
  return lines.join('\n')
}

function phaseText(p: Phase, ms: Measurement[], day: string): string {
  const w = weeks(p, day)
  const lines = [`${typeLabel(p.type)} · ${statusLabel(p.status)} · ${p.start ?? 'bez startu'} → ${p.end ?? '…'}${w != null ? ` (${fmtNum(w)} tyg.)` : ''} · id ${p.id}`]
  if (p.goal) lines.push(`Cel: ${p.goal}`)
  const macro = macroLine(p)
  lines.push(`Ramy: ${p.kcal != null ? `${fmtNum(p.kcal)} kcal` : 'kcal —'}${macro ? ` · ${macro}` : ''}${p.paceTarget != null ? ` · plan tempa ${signed(p.paceTarget, 'kg/tydz.')}` : ''}`)
  for (const m of RESULT_METRICS) {
    const r = result(p, ms, m.id)
    if (r) lines.push(`Wynik ${m.label.toLowerCase()}: ${fmtNum(r.start.value)} → ${fmtNum(r.end.value)} ${m.unit} (${signed(r.change, m.unit)}${r.perWeek != null ? `, ${signed(r.perWeek, `${m.unit}/tydz.`)}` : ''}; ${fmtDay(r.start.date)}–${fmtDay(r.end.date)})`)
  }
  const gaps = missing(p)
  if (gaps.length) lines.push(`Brakuje: ${gaps.join(', ')}`)
  if (p.note) lines.push(`Notatka: ${p.note}`)
  return lines.join('\n')
}

// ---------- odczyt ----------

export async function stan(store: Store, day = today()): Promise<string> {
  const [sessions, ms, phases, programs] = await Promise.all([loadSessions(store), measurementsOf(store), phasesOf(store), store.programs()])
  const out: string[] = []
  const cur = ordered(phases).find((p) => p.status === 'ongoing')
  out.push('## Faza', cur ? phaseText(cur, ms, day) : 'Brak trwającej fazy.')
  out.push('', '## Ostatnie pomiary')
  if (!ms.length) out.push('Brak pomiarów.')
  for (const m of ms.slice(-3).reverse()) out.push(`- ${fmtDay(m.date)}: ${m.values.map((v) => `${metricOf(v).label} ${fmtNum(v.value)} ${v.unit}`).join(', ')}`)
  for (const d of derived(ms)) out.push(`- ${d.label} ${fmtNum(d.value)} (z: ${d.from})`)
  out.push('', '## Ostatnie sesje')
  if (!sessions.length) out.push('Brak sesji.')
  for (const l of sessions.slice(0, 5)) out.push(`### ${sessionHead(l)}`, ...l.entries.map(entryLine), ...(l.session.note ? [`Notatka: ${l.session.note}`] : []))
  const plan = activePlan(programs)
  out.push('', '## Aktywny plan', plan ? planText(plan) : 'Brak aktywnego planu.')
  return out.join('\n')
}

export async function sesje(store: Store, a: { od?: string; do?: string; limit?: number }): Promise<string> {
  let list = await loadSessions(store)
  if (a.od) list = list.filter((l) => !l.session.startedAt || l.session.startedAt.slice(0, 10) >= a.od!)
  if (a.do) list = list.filter((l) => !l.session.startedAt || l.session.startedAt.slice(0, 10) <= a.do!)
  const n = list.length
  list = list.slice(0, a.limit ?? 20)
  if (!list.length) return 'Brak sesji w tym zakresie.'
  return [`${n} sesji${n > list.length ? `, pokazuję ${list.length} najnowszych` : ''}:`,
    ...list.map((l) => `- ${sessionHead(l)} · ${l.entries.length} ćw., ${l.entries.reduce((k, e) => k + doneSets(e.sets).length, 0)} serii${l.session.note ? ` · ${l.session.note}` : ''}`)].join('\n')
}

export async function sesja(store: Store, id: string): Promise<string> {
  const l = (await loadSessions(store)).find((x) => x.session.id === id)
  if (!l) return `Nie ma aktywnej sesji o id ${id}.`
  return [sessionHead(l), ...(l.session.endedAt ? [] : ['(sesja otwarta)']), ...l.entries.map(entryLine), ...(l.session.note ? [`Notatka: ${l.session.note}`] : [])].join('\n')
}

export async function historiaCwiczenia(store: Store, nazwa: string, limit = 10): Promise<string> {
  const q = norm(nazwa)
  const lib = (await store.exercises()).filter((e) => e.status === 'active')
  const hit = lib.find((e) => norm(e.name) === q || e.aliases.some((x) => norm(x) === q)) ?? lib.find((e) => norm(e.name).includes(q))
  const sessions = await loadSessions(store)
  const rows = sessions.flatMap((l) => l.entries
    .filter((e) => (hit ? e.exerciseId === hit.id : norm(e.nameSnapshot ?? e.exerciseId).includes(q)))
    .map((e) => ({ l, e })))
  if (!rows.length) {
    const names = lib.map((e) => e.name).sort((a, b) => a.localeCompare(b, 'pl'))
    return `Nie znalazłem ćwiczenia „${nazwa}”. Ćwiczenia w bibliotece: ${names.join(', ')}.`
  }
  const weight = (hit?.mode ?? 'weight') === 'weight' && !hit?.counterweight
  const out = [`${hit?.name ?? nazwa}: ${rows.length} sesji${rows.length > limit ? `, pokazuję ${limit} najnowszych` : ''}.${weight ? ' Szac. 1RM = najlepsza seria sesji wzorem Epleya: kg × (1 + powt./30).' : ''}`]
  for (const { l, e } of rows.slice(0, limit)) {
    const v = weight ? entryValue(e.sets, 'e1rm') : null
    out.push(`${entryLine(e).replace(/^- [^:]+:/, `- ${sessionLabel(l.session)}:`)}${v != null ? ` · szac. 1RM ${fmtNum(v)} kg` : ''}`)
  }
  return out.join('\n')
}

export async function pomiary(store: Store, a: { miara?: string; limit?: number }): Promise<string> {
  const ms = await measurementsOf(store)
  if (!ms.length) return 'Brak pomiarów.'
  if (a.miara) {
    const pts = ms.flatMap((m) => m.values.filter((v) => v.metric === a.miara).map((v) => `- ${fmtDay(m.date)}: ${fmtNum(v.value)} ${v.unit}`))
    return pts.length ? [`${a.miara}: ${pts.length} pomiarów (od najstarszego)`, ...pts.slice(-(a.limit ?? 50))].join('\n') : `Brak pomiarów miary „${a.miara}”. Miary: ${METRICS.map((m) => m.id).join(', ')}.`
  }
  return ms.slice(-(a.limit ?? 10)).reverse().map((m) => `- ${fmtDay(m.date)} · id ${m.id}: ${m.values.map((v) => `${metricOf(v).label} ${fmtNum(v.value)} ${v.unit}`).join(', ')}${m.note ? ` · ${m.note}` : ''}`).join('\n')
}

export async function fazy(store: Store, id?: string, day = today()): Promise<string> {
  const [phases, ms] = await Promise.all([phasesOf(store), measurementsOf(store)])
  if (!phases.length) return 'Brak faz.'
  if (!id) return ordered(phases).map((p) => phaseText(p, ms, day)).join('\n\n')
  const p = phases.find((x) => x.id === id)
  if (!p) return `Nie ma fazy o id ${id}.`
  const revs = (await store.phaseRevisions(id)).sort((a, b) => a.doc.rev - b.doc.rev)
  const hist = revs.map(({ doc: d }) => {
    const n = d.nutrition
    return `- rewizja ${d.rev}, ${d.updated_at.slice(0, 10)} (${d.device_id === DEVICE ? 'agent' : 'aplikacja'}): ${n.kcal ?? '—'} kcal · B ${n.protein_g ?? '–'} / T ${n.fat_g ?? '–'} / W ${n.carbs_g ?? '–'} g · tempo ${d.pace_target_kg_week ?? '—'} · status ${d.status}`
  })
  return [phaseText(p, ms, day), '', 'Historia zmian (każda rewizja z serwera; data = dzień zapisu):', ...hist].join('\n')
}

export async function plan(store: Store): Promise<string> {
  const p = activePlan(await store.programs())
  return p ? planText(p) : 'Brak aktywnego planu.'
}

// ---------- zapis: projekt → potwierdzenie → zapis (A4) ----------

type Pending = { kind: 'measurement'; doc: ContractMeasurementDoc } | { kind: 'phase'; doc: ContractPhaseDoc }
const TTL = 15 * 60_000
const pending = new Map<string, Pending & { expires: number; preview: string }>()

function code(): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => abc[b % abc.length]).join('')
}

function hold(p: Pending, preview: string, nowMs: number): string {
  for (const [k, v] of pending) if (v.expires < nowMs) pending.delete(k)
  const c = code()
  pending.set(c, { ...p, preview, expires: nowMs + TTL })
  return `${preview}\n\nNic jeszcze nie zapisano. Pokaż to użytkownikowi. Po jego wyraźnym „tak” wywołaj zatwierdz z kodem ${c} (ważny 15 min).`
}

const isoNow = (nowMs: number) => new Date(nowMs).toISOString()

export async function zaproponujPomiar(store: Store, a: { data: string; wartosci: { miara: string; wartosc: number }[]; notatka?: string }, nowMs = Date.now()): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.data)) return 'Data w formacie RRRR-MM-DD.'
  if (!a.wartosci.length) return 'Podaj co najmniej jedną wartość.'
  const bad = a.wartosci.filter((v) => !METRICS.some((m) => m.id === v.miara))
  if (bad.length) return `Nieznane miary: ${bad.map((v) => v.miara).join(', ')}. Dostępne: ${METRICS.map((m) => `${m.id} (${m.unit})`).join(', ')}.`
  const [docs, who] = await Promise.all([store.measurements(), store.who()])
  const active = docs.filter((d) => d.status === 'active')
  const same = active.find((d) => d.date === a.data)
  const values = [...(same?.values ?? [])]
  for (const v of a.wartosci) {
    const m = METRICS.find((x) => x.id === v.miara)!
    const i = values.findIndex((x) => x.metric === v.miara)
    const nv = { metric: v.miara, value: v.wartosc, unit: m.unit }
    if (i >= 0) values[i] = nv
    else values.push(nv)
  }
  const doc: ContractMeasurementDoc = {
    schema: 'trener.measurement/1', id: same?.id ?? crypto.randomUUID(), user_id: who.userId, rev: (same?.rev ?? 0) + 1,
    updated_at: isoNow(nowMs), device_id: DEVICE, date: a.data, values,
    note: a.notatka !== undefined ? a.notatka || null : same?.note ?? null, status: 'active',
  }
  const warn: string[] = []
  for (const v of a.wartosci) {
    const prev = active.filter((d) => d.date < a.data).sort((x, y) => y.date.localeCompare(x.date))
      .flatMap((d) => d.values.filter((x) => x.metric === v.miara))[0]
    const w = checkValue(v.miara, v.wartosc, prev?.value ?? null)
    if (w) warn.push(w)
  }
  const preview = [
    same ? `Poprawka pomiaru z ${fmtDay(a.data)} (rewizja ${doc.rev}; poprzednia zostaje w historii):` : `Nowy pomiar z ${fmtDay(a.data)}:`,
    ...values.map((v) => `- ${METRICS.find((m) => m.id === v.metric)?.label ?? v.metric}: ${fmtNum(v.value)} ${v.unit}`),
    ...(doc.note ? [`Notatka: ${doc.note}`] : []),
    ...warn.map((w) => `Uwaga: ${w}`),
  ].join('\n')
  return hold({ kind: 'measurement', doc }, preview, nowMs)
}

export interface PhasePatch {
  id?: string; kcal?: number | null; bialko_g?: number | null; tluszcz_g?: number | null; wegle_g?: number | null
  tempo_kg_tydz?: number | null; cel?: string; koniec?: string | null; powod: string
}

export async function zaproponujZmianeFazy(store: Store, a: PhasePatch, nowMs = Date.now()): Promise<string> {
  if (!a.powod?.trim()) return 'Podaj powód zmiany — zapisze się w notatce fazy z datą.'
  const docs = (await store.phases()).filter((d) => d.status !== 'deleted')
  const cur = a.id ? docs.find((d) => d.id === a.id) : docs.find((d) => d.status === 'ongoing')
  if (!cur) return a.id ? `Nie ma fazy o id ${a.id}.` : 'Brak trwającej fazy. Podaj id fazy (narzędzie fazy).'
  const n = { ...cur.nutrition }
  if (a.kcal !== undefined) n.kcal = a.kcal
  if (a.bialko_g !== undefined) n.protein_g = a.bialko_g
  if (a.tluszcz_g !== undefined) n.fat_g = a.tluszcz_g
  if (a.wegle_g !== undefined) n.carbs_g = a.wegle_g
  const stamp = fmtDay(isoNow(nowMs).slice(0, 10))
  const doc: ContractPhaseDoc = {
    ...cur, rev: cur.rev + 1, updated_at: isoNow(nowMs), device_id: DEVICE, nutrition: n,
    pace_target_kg_week: a.tempo_kg_tydz !== undefined ? a.tempo_kg_tydz : cur.pace_target_kg_week,
    goal: a.cel !== undefined ? a.cel || null : cur.goal,
    end: a.koniec !== undefined ? a.koniec : cur.end,
    note: [cur.note, `[${stamp}] ${a.powod.trim()}`].filter(Boolean).join('\n'),
  }
  const diff: string[] = []
  const show = (label: string, was: unknown, now: unknown) => { if (was !== now) diff.push(`- ${label}: ${was ?? '—'} → ${now ?? '—'}`) }
  show('kcal', cur.nutrition.kcal, n.kcal)
  show('białko g', cur.nutrition.protein_g, n.protein_g)
  show('tłuszcz g', cur.nutrition.fat_g, n.fat_g)
  show('węglowodany g', cur.nutrition.carbs_g, n.carbs_g)
  show('plan tempa kg/tydz.', cur.pace_target_kg_week, doc.pace_target_kg_week)
  show('cel', cur.goal, doc.goal)
  show('koniec', cur.end, doc.end)
  if (!diff.length) return 'Te wartości już są w fazie — nic do zmiany.'
  const preview = [`Zmiana fazy „${typeLabel(cur.type)}” od ${cur.start ?? '—'} (rewizja ${doc.rev}; poprzednia zostaje w historii):`, ...diff,
    `- notatka: dopisane „[${stamp}] ${a.powod.trim()}”`].join('\n')
  return hold({ kind: 'phase', doc }, preview, nowMs)
}

export async function zatwierdz(store: Store, kod: string, nowMs = Date.now()): Promise<string> {
  const p = pending.get(kod.trim().toUpperCase())
  if (!p || p.expires < nowMs) return 'Nie ma takiego kodu albo wygasł. Przygotuj zmianę jeszcze raz.'
  pending.delete(kod.trim().toUpperCase())
  if (p.kind === 'measurement') await store.insertMeasurement(p.doc)
  else await store.insertPhase(p.doc)
  return `Zapisane (rewizja ${p.doc.rev}). Aplikacja pokaże to po najbliższej synchronizacji.\n${p.preview}`
}
