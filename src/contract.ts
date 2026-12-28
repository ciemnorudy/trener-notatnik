import type { Entry, EntryTarget, Exercise, FailAction, Measurement, Phase, PhaseStatus, PhaseType, Plan, PlanAlt, PlanDay, PlanRuleDefault, Progression, Recipe, Session, SetKind, SetRow } from './db'

/**
 * Format wymiany: dokumenty zgodne z kontraktami z ../docs/contracts/
 * (trener.session/4, trener.program/4; odczyt także starszych). Czyste funkcje, bez bazy.
 * Model wewnętrzny aplikacji może się różnić; na zewnątrz wychodzi tylko to.
 */

export interface Identity {
  userId: string
  deviceId: string
}

export interface ContractSet {
  order: number
  reps: number | null
  kg: number | null
  assist?: string | null
  side?: 'L' | 'R' | null
  duration_s?: number | null
  note?: string | null
  skipped?: boolean            // /3: seria świadomie pominięta (S7); wtedy reps i kg null
  kind?: SetKind               // /4: typ serii (P6); brak = work
  rir?: number | null          // /4: zapas powtórzeń (P6)
}

/** /4: cel na dziś zapisany przy wpisie (P3). */
export interface ContractTarget {
  reps: number
  sets: number
  kg: number | null
  status: EntryTarget['status']
  rule: EntryTarget['rule']
  why: string
  program_rev?: number | null
}

export interface ContractExercise {
  order: number
  exercise_id: string | null
  name: string
  variant: string | null
  setup: string | null
  status: 'done' | 'skipped' | 'swapped'
  swapped_from: string | null
  mode: 'sets' | 'text'
  sets: ContractSet[]
  text: string | null
  note: string | null
  role?: string | null             // /4: rola pozycji planu (P4)
  target?: ContractTarget | null   // /4: cel na dziś (P3)
}

export interface ContractSession {
  schema: 'trener.session/1' | 'trener.session/2' | 'trener.session/3' | 'trener.session/4'   // zapis: /4; odczyt: wszystkie (S6, S8)
  id: string
  user_id: string
  rev: number
  updated_at: string
  device_id: string
  status?: 'active' | 'deleted'                     // /2: wymagane; /1: brak = active
  source: 'app' | 'import_sheet' | 'import_csv'
  started_at: string | null
  ended_at: string | null
  date_precision: 'exact' | 'day' | 'approx' | 'unknown'
  plan: { program_id: string; program_name: string; day: string } | null
  note: string | null
  exercises: ContractExercise[]
  import_ref: Record<string, unknown> | null
}

/** /3: reakcja reguły i reguła progresji (P2–P4). */
export interface ContractFailAction { kind: FailAction['kind']; pct?: number | null; round_kg?: number | null }
export interface ContractProgression {
  type: Progression['type']
  succ_needed?: number
  sum_target?: number | null
  stages?: string[]
  on_exhaust?: ContractFailAction | null
  fail?: { after: number; action: ContractFailAction } | null
  history_key?: 'exercise' | 'variant' | 'slot'
  break_days?: number | null
  rep_step?: number | null                       // /4
  spread?: 'weakest' | 'all' | null              // /4
}
export interface ContractPrescription {
  sets: number | null
  reps_min: number | null
  reps_max: number | null
  ladder: string[]
  load: string | null
  text: string | null
  rir?: string | null
  step_kg?: number | null
  step_text?: string | null
  progression?: ContractProgression | null      // /3
}
type ContractMode = 'weight' | 'bodyweight' | 'assist' | null

export interface ContractProgram {
  schema: 'trener.program/1' | 'trener.program/2' | 'trener.program/3' | 'trener.program/4'   // zapis: /4; odczyt: wszystkie (Q6)
  id: string
  user_id: string
  rev: number
  updated_at: string
  name: string
  status: 'active' | 'archived'
  active_from: string | null
  active_to: string | null
  note: string | null
  description?: string | null      // /2: wymagane
  default_progression?: { progression: ContractProgression; step_kg?: number | null } | null   // /4
  days: {
    order: number
    label: string
    name: string | null
    exercises: {
      order: number
      exercise_id: string | null
      name: string
      default_variant: string | null
      prescription: ContractPrescription | null
      note: string | null
      role?: string | null                       // /3 (P4)
      exercise_mode?: ContractMode               // /3: sposób zapisu (usterka 10)
      counterweight?: boolean | null             // /3
      alternatives?: {
        exercise_id: string | null; name: string; default_variant?: string | null; note?: string | null
        prescription?: ContractPrescription | null; exercise_mode?: ContractMode; counterweight?: boolean | null   // /3 (P5)
      }[]   // /2: wymagane
    }[]
  }[]
}

export interface ContractExport {
  format: 'trener.export/1'
  exported_at: string
  programs: ContractProgram[]
  sessions: ContractSession[]
}

const blank = (t: string | null | undefined): string | null => (t && t.trim() ? t.trim() : null)

/** K3: aplikacja = exact; import z datą = znany dzień (godzina umowna); import bez daty = unknown. */
export function datePrecision(s: Session): ContractSession['date_precision'] {
  if (s.datePrecision) return s.datePrecision
  if (!s.startedAt) return 'unknown'
  return s.source === 'app' ? 'exact' : 'day'
}

function toSet(s: SetRow, order: number): ContractSet {
  if (s.skipped) return { order, reps: null, kg: null, skipped: true }   // S7
  const out: ContractSet = { order, reps: s.reps, kg: s.kg }
  if (s.assist) out.assist = s.assist
  if (s.side) out.side = s.side
  if (s.durationS != null) out.duration_s = s.durationS
  if (blank(s.note)) out.note = blank(s.note)
  if (s.kind && s.kind !== 'work') out.kind = s.kind
  if (s.rir != null) out.rir = s.rir
  return out   // flagi jakości nie należą do kontraktu (K13)
}

/** Zdarzenia (chipy) nie mają pola w kontrakcie: trafiają do notatki jako tekst, nic nie ginie. */
function entryNote(e: Entry): string | null {
  const events = e.events.filter((ev) => ev !== 'Skip' && ev !== 'Zamiana')
  const parts = [events.length ? `Zdarzenia: ${events.join(', ')}` : '', e.note.trim()].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

export function toContractExercise(e: Entry, order: number, names: Map<string, Exercise>): ContractExercise {
  const text = blank(e.text)
  const mode: 'sets' | 'text' = e.mode === 'text' && text ? 'text' : 'sets'
  // w trybie tekstowym serie są ukryte przed użytkownikiem, więc nie wychodzą na zewnątrz
  // pominięta seria zostaje na swoim miejscu (S7); puste sloty odpadają
  const sets = mode === 'text' ? [] : e.sets.filter((s) => s.skipped || s.reps !== null || s.kg !== null || s.durationS != null).map(toSet)
  const swapped = !!blank(e.swappedFrom)
  const skipped = !swapped && !sets.some((s) => !s.skipped) && mode === 'sets' && e.events.includes('Skip')
  return {
    order,
    exercise_id: e.exerciseId || null,
    name: e.nameSnapshot || names.get(e.exerciseId)?.name || e.exerciseId,
    variant: blank(e.variant),
    setup: blank(e.setup),
    status: swapped ? 'swapped' : skipped ? 'skipped' : 'done',
    swapped_from: swapped ? blank(e.swappedFrom) : null,
    mode,
    sets,
    text,                                   // K9: surowy zapis zostaje także przy rozpoznanych seriach
    note: entryNote(e),
    role: blank(e.role),
    target: e.target ? { reps: e.target.reps, sets: e.target.sets, kg: e.target.kg, status: e.target.status, rule: e.target.rule, why: e.target.why, program_rev: e.target.programRev ?? null } : null,
  }
}

export function toContractSession(
  s: Session,
  entries: Entry[],
  names: Map<string, Exercise>,
  plans: Map<string, Plan>,
  who: Identity,
): ContractSession {
  const plan = s.planId ? plans.get(s.planId) : undefined
  const live = entries.filter((e) => !e.deletedAt).sort((a, b) => a.order - b.order)
  const importRef: Record<string, unknown> = {}
  if (s.source !== 'app' && s.dateNote) importRef.date_note = s.dateNote
  if (s.source !== 'app') importRef.seq = s.sortKey               // kolejność historii bez dat
  return {
    schema: 'trener.session/4',
    id: s.id,
    user_id: who.userId,
    rev: s.rev ?? 1,
    updated_at: s.updatedAt,
    device_id: s.source === 'app' ? who.deviceId : 'import',
    status: s.deletedAt ? 'deleted' : 'active',
    source: s.source === 'app' ? 'app' : 'import_sheet',
    started_at: s.startedAt,
    ended_at: s.endedAt,
    date_precision: datePrecision(s),
    plan: plan || s.dayId
      ? { program_id: plan ? (plan.lineageId ?? plan.id) : 'nieznany', program_name: plan?.name ?? '', day: s.dayName }
      : null,
    note: blank(s.note),
    exercises: live.map((e, i) => toContractExercise(e, i, names)),
    import_ref: Object.keys(importRef).length ? importRef : null,
  }
}

/** „6–12” → 6, 12 · „8” → 8, 8 · inne → null (tekst zostaje w `text`). */
export function parseReps(reps: string | null | undefined): { min: number | null; max: number | null } {
  const t = (reps ?? '').trim()
  const range = t.match(/^(\d+)\s*[–—-]\s*(\d+)$/)
  if (range) return { min: Number(range[1]), max: Number(range[2]) }
  if (/^\d+$/.test(t)) return { min: Number(t), max: Number(t) }
  return { min: null, max: null }
}

/** Wersje planu = rewizje jednego programu (P1). Status programu: aktywny, dopóki ma bieżącą wersję. */
function toProgression(p: Progression | null | undefined): ContractProgression | null {
  if (!p) return null
  const act = (a: FailAction): ContractFailAction => ({ kind: a.kind, pct: a.pct ?? null, round_kg: a.roundKg ?? null })
  const out: ContractProgression = { type: p.type, history_key: p.historyKey ?? 'exercise', break_days: p.breakDays ?? null }
  if (p.type === 'linear') out.succ_needed = Math.max(1, p.succNeeded ?? 1)
  if (p.type === 'sum') out.sum_target = p.sumTarget ?? null
  if (p.type === 'staged') { out.stages = [...(p.stages ?? [])]; out.on_exhaust = p.onExhaust ? act(p.onExhaust) : null }
  out.fail = p.fail ? { after: p.fail.after, action: act(p.fail.action) } : null
  if (p.type === 'ladder' && p.repStep != null && p.repStep !== 1) out.rep_step = p.repStep
  if (p.type === 'ladder' && p.spread) out.spread = p.spread
  return out
}

function fromProgression(p: ContractProgression | null | undefined): Progression | null {
  if (!p) return null
  const act = (a: ContractFailAction): FailAction => ({ kind: a.kind, pct: a.pct ?? null, roundKg: a.round_kg ?? null })
  return {
    type: p.type, succNeeded: p.succ_needed ?? null, sumTarget: p.sum_target ?? null, stages: p.stages ? [...p.stages] : null,
    onExhaust: p.on_exhaust ? act(p.on_exhaust) : null, fail: p.fail ? { after: p.fail.after, action: act(p.fail.action) } : null,
    historyKey: p.history_key ?? 'exercise', breakDays: p.break_days ?? null,
    ...(p.rep_step != null ? { repStep: p.rep_step } : {}), ...(p.spread ? { spread: p.spread } : {}),
  }
}

/** /4: reguła planu z dokumentu; starsze wersje jej nie znają (null). */
export function fromContractDefault(doc: Pick<ContractProgram, 'default_progression'>): PlanRuleDefault | null {
  const d = doc.default_progression
  const progression = d ? fromProgression(d.progression) : null
  return progression ? { progression, stepKg: d!.step_kg ?? null } : null
}

function toPrescription(it: Recipe): ContractPrescription | null {
  const r = parseReps(it.reps)
  const ladder = (it.ladder ?? []).map((x) => x.trim()).filter(Boolean)
  const has = it.sets != null || blank(it.reps) || blank(it.load) || blank(it.rir) || it.stepKg != null || blank(it.stepText) || ladder.length > 0 || !!it.progression
  return has
    ? {
        sets: it.sets ?? null, reps_min: r.min, reps_max: r.max, ladder, load: blank(it.load), text: blank(it.reps),
        rir: blank(it.rir), step_kg: it.stepKg ?? null, step_text: blank(it.stepText), progression: toProgression(it.progression),
      }
    : null
}

function fromPrescription(p: ContractPrescription | null | undefined): Recipe {
  const reps = p?.text ?? (p?.reps_min != null ? (p.reps_min === p.reps_max ? String(p.reps_min) : `${p.reps_min}–${p.reps_max}`) : null)
  return {
    sets: p?.sets ?? null, reps, load: p?.load ?? null, rir: p?.rir ?? null, stepKg: p?.step_kg ?? null, stepText: p?.step_text ?? null,
    ...(p?.ladder?.length ? { ladder: [...p.ladder] } : {}),
    ...(p?.progression ? { progression: fromProgression(p.progression) } : {}),
  }
}

const modeOf = (e: Exercise | undefined): { exercise_mode: ContractMode; counterweight: boolean | null } =>
  e ? { exercise_mode: e.mode ?? 'weight', counterweight: (e.mode ?? 'weight') === 'weight' ? !!e.counterweight : null } : { exercise_mode: null, counterweight: null }

export function toContractPrograms(plans: Plan[], names: Map<string, Exercise>, who: Identity): ContractProgram[] {
  const lineages = new Map<string, Plan[]>()
  for (const p of plans) {
    const key = p.lineageId ?? p.id
    lineages.set(key, [...(lineages.get(key) ?? []), p])
  }
  const out: ContractProgram[] = []
  for (const [id, versions] of lineages) {
    versions.sort((a, b) => a.version - b.version)
    const first = versions[0]
    versions.forEach((p, i) => {
      // Status w tej wersji (brak = aktywny: dane sprzed wielu planów)
      const archived = p.status === 'archived'
      out.push({
        schema: 'trener.program/4',
        id,
        user_id: who.userId,
        rev: i + 1,
        updated_at: p.createdAt,
        name: p.name,
        status: archived ? 'archived' : 'active',
        active_from: first.createdAt.slice(0, 10),
        active_to: archived ? p.createdAt.slice(0, 10) : null,
        note: blank(p.reason),
        description: blank(p.description),
        default_progression: p.defaultRule ? { progression: toProgression(p.defaultRule.progression)!, step_kg: p.defaultRule.stepKg ?? null } : null,
        days: p.days.map((d, di) => ({
          order: di,
          label: d.name,
          name: null,
          exercises: d.items.map((it, ii) => ({
            order: ii,
            exercise_id: it.exerciseId,
            name: names.get(it.exerciseId)?.name ?? it.exerciseId,
            default_variant: blank(it.variant),
            prescription: toPrescription(it),
            note: blank(it.note),
            role: blank(it.role),
            ...modeOf(names.get(it.exerciseId)),
            alternatives: (it.alternatives ?? []).map((a) => ({
              exercise_id: a.exerciseId, name: names.get(a.exerciseId)?.name ?? a.exerciseId,
              default_variant: blank(a.variant), note: blank(a.note),
              prescription: toPrescription(a), ...modeOf(names.get(a.exerciseId)),
            })),
          })),
        })),
      })
    })
  }
  return out
}

// ---------- w drugą stronę: dokument kontraktu → model aplikacji (synchronizacja) ----------

const KNOWN_EVENTS = ['Skip', 'Deload', 'Zamiana', 'Ból / dyskomfort', 'Brak sprzętu']

/** Odwrotność entryNote: „Zdarzenia: Deload, Brak sprzętu · tekst” → zdarzenia + notatka. */
export function splitNote(note: string | null): { events: string[]; note: string } {
  const t = note ?? ''
  const m = t.match(/^Zdarzenia: ([^·]+?)(?: · ([\s\S]*))?$/)
  if (!m) return { events: [], note: t }
  const events = m[1].split(',').map((x) => x.trim())
  if (!events.every((e) => KNOWN_EVENTS.includes(e))) return { events: [], note: t }
  return { events, note: m[2] ?? '' }
}

export function fromContractSession(
  doc: ContractSession,
  ctx: { planId: string | null; dayId: string | null },
): { session: Session; entries: Entry[] } {
  const ref = (doc.import_ref ?? {}) as { seq?: number; date_note?: string }
  const sortKey = doc.started_at ? Date.parse(doc.started_at) : typeof ref.seq === 'number' ? ref.seq : 0
  const session: Session = {
    id: doc.id,
    planId: ctx.planId,
    dayId: ctx.dayId,
    dayName: doc.plan?.day ?? 'Pusta sesja',
    startedAt: doc.started_at,
    endedAt: doc.ended_at,
    sortKey,
    source: doc.source === 'app' ? 'app' : 'import',
    dateNote: doc.source === 'app' ? undefined : ref.date_note,
    datePrecision: doc.date_precision,
    rev: doc.rev,
    note: doc.note ?? undefined,
    updatedAt: doc.updated_at,
    deletedAt: doc.status === 'deleted' ? doc.updated_at : null,
  }
  const entries: Entry[] = doc.exercises.map((x) => {
    const { events, note } = splitNote(x.note)
    if (x.status === 'skipped' && !events.includes('Skip')) events.unshift('Skip')
    return {
      id: `${doc.id}:${x.order}`,
      sessionId: doc.id,
      exerciseId: x.exercise_id ?? x.name,
      nameSnapshot: x.name,
      order: x.order,
      sortKey,
      variant: x.variant,
      setup: x.setup,
      swappedFrom: x.status === 'swapped' ? x.swapped_from : null,
      mode: x.mode,
      text: x.text,
      events,
      note,
      sets: x.sets.map((st) => ({
        reps: st.reps,
        kg: st.kg,
        assist: st.assist ?? null,
        side: st.side ?? null,
        durationS: st.duration_s ?? null,
        note: st.note ?? null,
        ...(st.skipped ? { skipped: true } : {}),
        ...(st.kind && st.kind !== 'work' ? { kind: st.kind } : {}),
        ...(st.rir != null ? { rir: st.rir } : {}),
      })),
      ...(x.role ? { role: x.role } : {}),
      ...(x.target ? { target: { reps: x.target.reps, sets: x.target.sets, kg: x.target.kg, status: x.target.status, rule: x.target.rule, why: x.target.why, programRev: x.target.program_rev ?? null } } : {}),
      updatedAt: doc.updated_at,
    }
  })
  return { session, entries }
}

/** Dni programu z kontraktu; id dni bierzemy z lokalnej wersji tego samego programu (po etykiecie), żeby sesje się nie rozjechały. */
export function fromContractDays(doc: ContractProgram, dayIdFor: (label: string) => string): PlanDay[] {
  return doc.days
    .slice()
    .sort((a, b) => a.order - b.order)
    .map((d) => ({
      id: dayIdFor(d.label),
      name: d.label,
      items: d.exercises
        .slice()
        .sort((a, b) => a.order - b.order)
        .map((it) => ({
          exerciseId: it.exercise_id ?? it.name,
          ...fromPrescription(it.prescription),
          variant: it.default_variant ?? null, note: it.note ?? null,
          ...(it.role ? { role: it.role } : {}),
          alternatives: (it.alternatives ?? []).map((a): PlanAlt => ({
            exerciseId: a.exercise_id ?? a.name, variant: a.default_variant ?? null, note: a.note ?? null,
            ...(a.prescription ? fromPrescription(a.prescription) : {}),
          })),
        })),
    }))
}

// ---------- ćwiczenia: trener.exercise/2 (czyta też /1) ----------

export interface ContractExerciseDoc {
  schema: 'trener.exercise/1' | 'trener.exercise/2' | 'trener.exercise/3'   // zapis: /3; odczyt: wszystkie (E11)
  id: string
  user_id: string
  rev: number
  updated_at: string
  device_id: string
  name: string
  aliases: string[]
  mode: 'weight' | 'bodyweight' | 'assist'
  counterweight?: boolean        // /2: wymagane; /1: brak = false
  levels?: string[]              // /3: wymagane; /1, /2: brak = []
  default_variant: string | null
  note: string | null
  status: 'active' | 'archived'
}

export function toContractExerciseDoc(e: Exercise, who: Identity): ContractExerciseDoc {
  return {
    schema: 'trener.exercise/3',
    id: e.id,
    user_id: who.userId,
    rev: e.rev ?? 1,
    updated_at: e.updatedAt,
    device_id: who.deviceId,
    name: e.name,
    aliases: e.aliases ?? [],
    mode: e.mode ?? 'weight',
    counterweight: (e.mode ?? 'weight') === 'weight' && !!e.counterweight,
    levels: e.mode === 'assist' ? e.levels ?? [] : [],
    default_variant: blank(e.defaultVariant),
    note: blank(e.note),
    status: e.archivedAt ? 'archived' : 'active',
  }
}

export function fromContractExerciseDoc(doc: ContractExerciseDoc, local: Exercise | undefined): Exercise {
  return {
    id: doc.id,
    name: doc.name,
    createdAt: local?.createdAt ?? doc.updated_at,
    updatedAt: doc.updated_at,
    mode: doc.mode,
    counterweight: doc.counterweight ?? false,
    levels: doc.levels ?? [],
    defaultVariant: doc.default_variant,
    note: doc.note,
    aliases: doc.aliases ?? [],
    archivedAt: doc.status === 'archived' ? (local?.archivedAt ?? doc.updated_at) : null,
    rev: doc.rev,
  }
}

// ---------- pomiary: trener.measurement/1 ----------

export interface ContractMeasurementDoc {
  schema: 'trener.measurement/1'
  id: string
  user_id: string
  rev: number
  updated_at: string
  device_id: string
  date: string
  values: { metric: string; value: number; unit: string; label?: string | null }[]
  note: string | null
  status: 'active' | 'deleted'
}

export function toContractMeasurementDoc(m: Measurement, who: Identity): ContractMeasurementDoc {
  return {
    schema: 'trener.measurement/1',
    id: m.id,
    user_id: who.userId,
    rev: m.rev ?? 1,
    updated_at: m.updatedAt,
    device_id: who.deviceId,
    date: m.date,
    values: m.values.map((v) => ({ metric: v.metric, value: v.value, unit: v.unit, ...(v.label ? { label: v.label } : {}) })),
    note: blank(m.note),
    status: m.deletedAt ? 'deleted' : 'active',
  }
}

export function fromContractMeasurementDoc(doc: ContractMeasurementDoc, local: Measurement | undefined): Measurement {
  return {
    id: doc.id,
    date: doc.date,
    values: doc.values.map((v) => ({ metric: v.metric, value: v.value, unit: v.unit, ...(v.label ? { label: v.label } : {}) })),
    note: doc.note ?? '',
    createdAt: local?.createdAt ?? doc.updated_at,
    updatedAt: doc.updated_at,
    deletedAt: doc.status === 'deleted' ? (local?.deletedAt ?? doc.updated_at) : null,
    rev: doc.rev,
  }
}

// ---------- fazy: trener.phase/1 ----------

export interface ContractPhaseDoc {
  schema: 'trener.phase/1'
  id: string
  user_id: string
  rev: number
  updated_at: string
  device_id: string
  type: PhaseType
  status: PhaseStatus | 'deleted'
  start: string | null
  end: string | null
  goal: string | null
  nutrition: { kcal: number | null; protein_g: number | null; fat_g: number | null; carbs_g: number | null }
  pace_target_kg_week: number | null
  activity: {
    steps_per_day: number | null; strength_per_week: number | null; cardio_per_week: number | null
    cardio_min: number | null; cardio_intensity: 'moderate' | 'vigorous' | null; other: string | null
  }
  program_id: string | null
  note: string | null
}

export function toContractPhaseDoc(p: Phase, who: Identity): ContractPhaseDoc {
  return {
    schema: 'trener.phase/1',
    id: p.id,
    user_id: who.userId,
    rev: p.rev ?? 1,
    updated_at: p.updatedAt,
    device_id: who.deviceId,
    type: p.type,
    status: p.deletedAt ? 'deleted' : p.status,
    start: p.start,
    end: p.end,
    goal: blank(p.goal),
    nutrition: { kcal: p.kcal, protein_g: p.protein, fat_g: p.fat, carbs_g: p.carbs },
    pace_target_kg_week: p.paceTarget,
    activity: {
      steps_per_day: p.steps, strength_per_week: p.strengthPerWeek, cardio_per_week: p.cardioPerWeek,
      cardio_min: p.cardioMin, cardio_intensity: p.cardioIntensity, other: blank(p.otherActivity),
    },
    program_id: p.planId,
    note: blank(p.note),
  }
}

export function fromContractPhaseDoc(doc: ContractPhaseDoc, local: Phase | undefined): Phase {
  const deleted = doc.status === 'deleted'
  return {
    id: doc.id,
    type: doc.type,
    status: doc.status === 'deleted' ? (local?.status ?? 'done') : doc.status,
    start: doc.start,
    end: doc.end,
    goal: doc.goal ?? '',
    kcal: doc.nutrition.kcal, protein: doc.nutrition.protein_g, fat: doc.nutrition.fat_g, carbs: doc.nutrition.carbs_g,
    paceTarget: doc.pace_target_kg_week,
    steps: doc.activity.steps_per_day, strengthPerWeek: doc.activity.strength_per_week, cardioPerWeek: doc.activity.cardio_per_week,
    cardioMin: doc.activity.cardio_min, cardioIntensity: doc.activity.cardio_intensity, otherActivity: doc.activity.other ?? '',
    planId: doc.program_id,
    note: doc.note ?? '',
    createdAt: local?.createdAt ?? doc.updated_at,
    updatedAt: doc.updated_at,
    deletedAt: deleted ? (local?.deletedAt ?? doc.updated_at) : null,
    rev: doc.rev,
  }
}
