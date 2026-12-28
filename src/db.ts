import Dexie, { type Table } from 'dexie'

/** Model danych notatnika. Wszystko z UUID i updatedAt — pod przyszłą synchronizację z bazą. */

/** Jak zapisywać serie na sali (kontrakt trener.exercise/1, E4). */
export type ExerciseMode = 'weight' | 'bodyweight' | 'assist'

export interface Exercise {
  id: string
  name: string
  createdAt: string
  updatedAt: string
  mode?: ExerciseMode            // brak = weight
  counterweight?: boolean        // E7: przy weight kg to odciążenie (mniej = postęp)
  levels?: string[]              // E8: przy assist — gumy od najłatwiejszej do najtrudniejszej
  defaultVariant?: string | null
  note?: string | null           // technika, ustawienie sprzętu
  aliases?: string[]             // poprzednie nazwy
  archivedAt?: string | null
  rev?: number                   // rewizja do synchronizacji (brak = 1)
}

/** Reakcja reguły (kontrakt trener.program/3: fail_action). */
export interface FailAction {
  kind: 'back_to_prev' | 'minus_pct' | 'next_stage' | 'hold'
  pct?: number | null
  roundKg?: number | null
}

/** Reguła progresji pozycji (trener.program/3, P2–P4). Brak = ladder bez reakcji na porażkę, historia per ćwiczenie, przerwa 21 dni. */
export interface Progression {
  type: 'ladder' | 'linear' | 'sum' | 'staged' | 'none'
  succNeeded?: number | null
  sumTarget?: number | null
  stages?: string[] | null
  onExhaust?: FailAction | null
  fail?: { after: number; action: FailAction } | null
  historyKey?: 'exercise' | 'variant' | 'slot'
  breakDays?: number | null
  /** program/4, ladder bez własnych szczebli: o ile powtórzeń rośnie cel na trening (brak = 1). */
  repStep?: number | null
  /** program/4: weakest — przyrost w najsłabszej serii (brak = weakest); all — wszystkie serie naraz. */
  spread?: 'weakest' | 'all' | null
}

/** program/4: reguła planu, którą dziedziczy każda pozycja bez własnej `progression`. */
export interface PlanRuleDefault {
  progression: Progression
  /** Skok reguły planu; pozycja z własnym `stepKg` zachowuje swój. */
  stepKg?: number | null
}

/** Recepta: wspólna dla pozycji i alternatywy (P5). */
export interface Recipe {
  sets?: number | null      // opis planu (nie podpowiedź na sali)
  reps?: string | null      // np. "6–12"
  load?: string | null      // obciążenie z planu, tekstem: "85", "fiolet"
  rir?: string | null       // Q1: „1–2”
  stepKg?: number | null    // Q2: skok w kg…
  stepText?: string | null  // …albo opis progresji („lżejsza guma”)
  ladder?: string[] | null  // szczeble progresji, np. ["3x6", "3x8", "3x10"]; brak = co jedno powtórzenie w przedziale
  progression?: Progression | null
}

export interface PlanItem extends Recipe {
  exerciseId: string
  variant?: string | null   // wariant domyślny z planu
  note?: string | null
  role?: string | null      // P4: rola pozycji („lekki”, „T1”) — osobna historia przy historyKey = slot
  alternatives?: PlanAlt[]  // Q3: inne ćwiczenia na to miejsce (↳)
}

/** Alternatywa pozycji planu: własne ćwiczenie, własny ciężar i historia; od trener.program/3 także własna recepta (P5). */
export interface PlanAlt extends Recipe {
  exerciseId: string
  variant?: string | null
  note?: string | null
}

export interface PlanDay {
  id: string
  name: string
  items: PlanItem[]
}

/** Plan z wersjami: zmiana = nowy wiersz, poprzedni dostaje supersededAt. */
export interface Plan {
  id: string
  name: string
  version: number
  days: PlanDay[]
  createdAt: string
  supersededAt: string | null
  reason?: string
  /** Stały identyfikator programu przez wszystkie wersje (kontrakt: program.id; version = rev). */
  lineageId?: string
  /** Stan programu w tej wersji. Brak = aktywny (dane sprzed wielu planów). Aktywny jest jeden plan naraz. */
  status?: 'active' | 'archived'
  /** Q5: opis i zasady planu (bloku), wolny tekst. */
  description?: string
  /** program/4: domyślna progresja planu. Brak = prosta progresja (+1 powtórzenie w najsłabszej serii). */
  defaultRule?: PlanRuleDefault | null
}

export interface Session {
  id: string
  planId: string | null
  dayId: string | null
  dayName: string
  startedAt: string | null      // null = import bez znanej daty
  endedAt: string | null
  sortKey: number               // kolejność: sesje z aplikacji = timestamp ms, import = numer sesji
  source: 'app' | 'import'
  dateNote?: string             // np. „najpóźniej 08.10.2026” dla importu
  /** Kontrakt K3: jak pewna jest data. Brak = wyliczane (app → exact). */
  datePrecision?: 'exact' | 'day' | 'approx' | 'unknown'
  /** Kontrakt K4: numer rewizji, +1 przy każdej zmianie sesji lub jej ćwiczeń. */
  rev?: number
  /** Notatka do całej sesji (K10), np. „Deload, po 3 tygodniach przerwy”. */
  note?: string
  updatedAt: string
  deletedAt?: string | null
}

export type SetFlag = 'suspect' | 'confirmed' | null

export interface SetRow {
  reps: number | null
  kg: number | null             // null = same powtórzenia (guma, masa ciała)
  flag?: SetFlag
  reason?: string               // dlaczego podejrzane
  assist?: string | null        // K7: wspomaganie zamiast ciężaru, np. „czerwona guma”
  side?: 'L' | 'R' | null       // K7: strona przy ćwiczeniu jednostronnym
  durationS?: number | null     // K7: ćwiczenia na czas
  note?: string | null          // K10: notatka do serii
  /** T17: seria świadomie pominięta (bez wyniku: reps i kg null). W kontrakcie od trener.session/3 (S7). */
  skipped?: boolean
  /** P6 (trener.session/4): typ serii; brak = robocza. */
  kind?: SetKind
  /** P6: zapas powtórzeń zadeklarowany po serii (0–10, co 0,5). */
  rir?: number | null
}

export type SetKind = 'warmup' | 'work' | 'top' | 'backoff' | 'amrap' | 'drop'

/** P3 (trener.session/4): cel na dziś zapisany przy pierwszej serii — co było zadane. */
export interface EntryTarget {
  reps: number
  sets: number
  kg: number | null
  status: 'start' | 'hold' | 'progress' | 'top' | 'break' | 'fail' | 'stage'
  rule: 'ladder' | 'linear' | 'sum' | 'staged'
  why: string
  programRev?: number | null
  /** Cel każdej serii (prosta progresja). Tylko lokalnie — kontrakt session/4 niesie `reps` i opis w `why`. */
  perSet?: number[]
}

/** Ćwiczenie w sesji: serie + furtka (wariant, zdarzenia, notatka). */
export interface Entry {
  id: string
  sessionId: string
  exerciseId: string
  order: number
  sortKey: number               // kopia z sesji (szybkie „poprzednio”)
  variant: string | null
  events: string[]
  note: string
  sets: SetRow[]
  /** K5: nazwa ćwiczenia w chwili zapisu. */
  nameSnapshot?: string
  setup?: string | null
  /** K11: zamiana ćwiczenia (pominięcie wynika ze zdarzenia „Skip” bez serii). */
  swappedFrom?: string | null
  /** K8: furtka — surowy zapis zamiast serii. */
  mode?: 'sets' | 'text'
  text?: string | null
  /** P4: rola pozycji planu w chwili sesji. */
  role?: string | null
  /** P3: cel na dziś zapisany przy pierwszej serii. */
  target?: EntryTarget | null
  updatedAt: string
  deletedAt?: string | null
}

/** Historia zmian: każda poprawka zakończonej sesji, decyzja w skrzynce, zmiana planu. */
export interface Change {
  id?: number
  at: string
  entity: 'entry' | 'session' | 'plan' | 'exercise' | 'measurement' | 'phase'
  entityId: string
  before: unknown
  after: unknown
  device: 'telefon' | 'komputer'
  reason?: string
}

/** Jedna wartość pomiaru; jednostka (i nazwa miary własnej) w środku — kontrakt trener.measurement/1 (M2). */
export interface MeasureValue {
  metric: string
  value: number
  unit: string
  label?: string | null
}

/** Jeden dzień pomiaru ciała (M1). */
export interface Measurement {
  id: string
  date: string                  // RRRR-MM-DD
  values: MeasureValue[]
  note: string
  createdAt: string
  updatedAt: string
  deletedAt?: string | null     // M4: usunięcie synchronizowane jako status deleted
  rev?: number
}

export type PhaseType = 'bulk' | 'lean_bulk' | 'cut' | 'maintenance' | 'break'
export type PhaseStatus = 'planned' | 'ongoing' | 'done'

/** Faza z ramami (kontrakt trener.phase/1). Wynik liczony z pomiarów, nie zapisywany (F1). */
export interface Phase {
  id: string
  type: PhaseType
  status: PhaseStatus
  start: string | null          // RRRR-MM-DD
  end: string | null
  goal: string
  kcal: number | null
  protein: number | null        // g/dzień
  fat: number | null
  carbs: number | null
  paceTarget: number | null     // kg/tydzień, ujemne = spadek
  steps: number | null          // kroki/dzień
  strengthPerWeek: number | null
  cardioPerWeek: number | null
  cardioMin: number | null      // minuty jednej sesji
  cardioIntensity: 'moderate' | 'vigorous' | null
  otherActivity: string
  planId: string | null         // lineageId planu (F4)
  note: string
  createdAt: string
  updatedAt: string
  deletedAt?: string | null
  rev?: number
}

export interface Setting {
  key: string
  value: unknown
}

export class TrenerDB extends Dexie {
  exercises!: Table<Exercise, string>
  plans!: Table<Plan, string>
  sessions!: Table<Session, string>
  entries!: Table<Entry, string>
  changes!: Table<Change, number>
  settings!: Table<Setting, string>
  measurements!: Table<Measurement, string>
  phases!: Table<Phase, string>

  constructor(name = 'trener-notatnik') {
    super(name)
    this.version(1).stores({
      exercises: 'id, name',
      plans: 'id, createdAt',
      sessions: 'id, sortKey',
      entries: 'id, sessionId, exerciseId, [exerciseId+sortKey]',
      changes: '++id, entityId, at',
      settings: 'key',
    })
    this.version(2).stores({ measurements: 'id, date' })     // iteracja 6: pomiary ciała
    this.version(3).stores({ phases: 'id, start' })          // iteracja 7: fazy
  }
}

export let db = new TrenerDB()

/** Tylko testy: świeża baza. */
export function useDatabase(name: string) {
  db = new TrenerDB(name)
  return db
}
