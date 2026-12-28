import { Fragment, useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { db, type ExerciseMode, type SetKind, type SetRow } from '../db'
import ProgressChart from '../chart'
import {
  EVENTS, MEASURES, checkSet, doneSets, eventLabel, fmtNum, fmtSetLong, fmtSets, hasSetData, loadLabel, parseNum, parseQuick,
  daysBetween, pickMeasure, planShort, progressPoints, sessionLabel, watermark, withPerSet, type Target,
} from '../logic'
import { BottomSheet, useToast, useWakeLock } from '../ui'
import { maxBase, maxPlan, MAX_GOOD_REPS, type MaxBase } from '../onerm'
import { modeShort } from '../setup'
import { ModeSheet } from './SetupParts'

/** keep: pola serii bez własnego pola na ekranie (strona L/P, czas, notatka) — edycja ich nie kasuje (usterka 2). */
interface Row { reps: string; kg: string; assist: string; skipped?: boolean; kind?: SetKind; rir?: string; keep?: Pick<SetRow, 'side' | 'durationS' | 'note'> }

/** P6: typ serii — tylko w dzienniku (plan nie przepisuje top/back-off). Brak = robocza. */
const KINDS: { k: SetKind; label: string }[] = [
  { k: 'warmup', label: 'rozgrzewka' }, { k: 'work', label: 'robocza' }, { k: 'top', label: 'top' },
  { k: 'backoff', label: 'back-off' }, { k: 'amrap', label: 'AMRAP' }, { k: 'drop', label: 'drop' },
]

const EMPTY: Row = { reps: '', kg: '', assist: '' }
const keepOf = (s: SetRow): Row['keep'] => {
  const k: Row['keep'] = {}
  if (s.side != null) k.side = s.side
  if (s.durationS != null) k.durationS = s.durationS
  if (s.note != null) k.note = s.note
  return Object.keys(k).length ? k : undefined
}
const toRow = (s: SetRow): Row => ({
  reps: s.reps === null ? '' : String(s.reps), kg: fmtNum(s.kg), assist: s.assist ?? '', skipped: s.skipped, keep: keepOf(s),
  ...(s.kind && s.kind !== 'work' ? { kind: s.kind } : {}), ...(s.rir != null ? { rir: fmtNum(s.rir) } : {}),
})
/** Typ i RIR serii (P6): tylko gdy wpisane. */
const extraOf = (r: Row): Pick<SetRow, 'kind' | 'rir'> => {
  const rir = r.rir?.trim() ? parseNum(r.rir) : null
  return { ...(r.kind && r.kind !== 'work' ? { kind: r.kind } : {}), ...(rir != null && rir >= 0 && rir <= 10 ? { rir: Math.round(rir * 2) / 2 } : {}) }
}
/** Sposób zapisu z biblioteki decyduje, co trafia do serii (kontrakt trener.exercise/1, E4). */
const toSet = (r: Row, mode: ExerciseMode): SetRow => r.skipped && !r.reps.trim() ? { reps: null, kg: null, skipped: true, ...r.keep, durationS: undefined } : ({
  reps: parseNum(r.reps),
  kg: mode === 'assist' ? null : parseNum(r.kg),
  assist: mode === 'assist' && r.assist.trim() ? r.assist.trim() : null,
  ...r.keep,
  ...extraOf(r),
})

/** Ekran ćwiczenia (P4): wykres, serie z „+/−”, pominięcie; rzadkie rzeczy zwinięte w „Więcej”. */
export default function EntryView({ sessionId, entryId }: { sessionId: string; entryId: string }) {
  const entry = useLiveQuery(() => db.entries.get(entryId), [entryId])
  const session = useLiveQuery(() => db.sessions.get(sessionId), [sessionId])
  const exercise = useLiveQuery(async () => (entry ? db.exercises.get(entry.exerciseId) : undefined), [entry?.exerciseId])
  const prev = useLiveQuery(async () => (entry ? (await data.previousEntry(entry.exerciseId, entry.sortKey)) ?? null : undefined), [entry?.exerciseId, entry?.sortKey])
  const tbase = useLiveQuery(async () => (entry ? (await data.targetBase(entry.exerciseId, entry.sortKey)) ?? null : undefined), [entry?.exerciseId, entry?.sortKey])
  // P2–P5: cel z reguły planu (pozycja albo recepta alternatywy), historia według klucza z planu
  const tcalc = useLiveQuery(async () => (entry && session ? data.targetFor(entry, session) : undefined),
    [entry?.id, entry?.exerciseId, entry?.variant, entry?.role, entry?.sortKey, session?.planId, session?.dayId, session?.startedAt])
  const prevSession = useLiveQuery(async () => (prev ? db.sessions.get(prev.sessionId) : undefined), [prev?.sessionId])
  const history = useLiveQuery(async () => (entry ? (await data.exerciseHistory(entry.exerciseId)).filter((r) => r.session.sortKey <= entry.sortKey) : []), [entry?.exerciseId, entry?.sortKey])
  const variants = useLiveQuery(async () => {
    if (!entry) return []
    const all = await db.entries.where('exerciseId').equals(entry.exerciseId).toArray()
    return [...new Set(all.map((e) => e.variant).filter((v): v is string => !!v))].sort()
  }, [entry?.exerciseId])
  /** Pozycja planu dla tego miejsca: wprost albo przez alternatywę (Q3); recepta alternatywy, gdy ją ma (P5). */
  const slot = useLiveQuery(async () => (session && entry ? data.slotFor(session, entry.exerciseId) : null), [session?.planId, session?.dayId, entry?.exerciseId])
  const planned = slot?.item ?? null
  const altNote = slot?.alt ? planned?.alternatives?.find((a) => a.exerciseId === entry?.exerciseId)?.note ?? null : null
  const swapOptions = planned ? [planned.exerciseId, ...(planned.alternatives ?? []).map((a) => a.exerciseId)].filter((x) => x !== entry?.exerciseId) : []
  const allNames = useLiveQuery(() => data.exerciseMap(), [])

  const [rows, setRows] = useState<Row[] | null>(null)
  const [dismissed, setDismissed] = useState<Set<number>>(new Set())
  const [note, setNote] = useState('')
  const [variantOpen, setVariantOpen] = useState(false)
  const [newVariant, setNewVariant] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [swapTo, setSwapTo] = useState<string | null>(null)
  const [quick, setQuick] = useState('')
  const [maxOpen, setMaxOpen] = useState(false)
  const [modeOpen, setModeOpen] = useState(false)
  const [detailOn, setDetailOn] = useState(false)
  const names = useLiveQuery(async () => (await db.exercises.toArray()).map((e) => e.name).sort(), [])
  const inited = useRef<string | null>(null)
  const toast = useToast()
  useWakeLock(!!session && !session.endedAt)

  useEffect(() => {
    if (!entry || prev === undefined || tbase === undefined || slot === undefined || tcalc === undefined || inited.current === entry.id) return
    inited.current = entry.id
    // usterka 9: szczebel celu z większą liczbą serii niż „sets” w planie dostaje tyle kratek
    const tSets = (entry.target ?? tcalc)?.sets ?? 0
    const warm = entry.sets.filter((x) => x.kind === 'warmup').length   // P6: rozgrzewka nie zabiera kratki serii z planu
    const n = Math.max(entry.sets.length, (slot?.recipe?.sets ?? 0) + warm, tSets + warm, planned ? 0 : prev ? doneSets(prev.sets).length : 0, 1)
    const r = entry.sets.map(toRow)
    while (r.length < n) r.push({ ...EMPTY })
    setRows(r)
    setNote(entry.note)
    setText(entry.text ?? '')
  }, [entry, prev, tbase, slot, planned, tcalc])

  if (!entry || !session || rows === null) return null

  const mode: ExerciseMode = exercise?.mode ?? 'weight'
  const topts = { counterweight: exercise?.counterweight, daysSince: daysBetween(tbase?.startedAt, session.startedAt ?? new Date().toISOString()), note: data.skippedNote(tbase?.skipped) }
  const baseSets = tbase?.entry.sets ?? null
  const closed = !!session.endedAt
  // P3: cel zapisany przy pierwszej serii ma pierwszeństwo (nie zmienia się, gdy zmienisz plan w trakcie); po zamknięciu tylko zapisany
  const target: Pick<Target, 'reps' | 'sets' | 'kg' | 'status' | 'why'> | null = entry.target ? withPerSet(entry.target, tcalc) : (closed ? null : tcalc ?? null)
  const wm = (i: number) => watermark(mode, slot?.recipe ?? null, baseSets, i, { ...topts, target: target ? { ...target, rule: entry.target?.rule ?? tcalc?.rule ?? 'ladder' } : null })
  const detail = detailOn || entry.sets.some((x) => (x.kind && x.kind !== 'work') || x.rir != null)
  const textMode = entry.mode === 'text'
  const skipped = entry.events.includes('Skip')

  const save = (next: Row[]) => {
    setRows(next)
    data.updateEntry(entry.id, { sets: next.map((r) => toSet(r, mode)) })
  }
  const setKind = (i: number, kind: SetKind) => save(rows.map((r, j) => (j === i ? { ...r, kind: kind === 'work' ? undefined : kind } : r)))
  const edit = (i: number, field: 'reps' | 'kg' | 'assist' | 'rir', value: string) => {
    const next = rows.map((r, j) => (j === i ? { ...r, [field]: value, skipped: false } : r))
    setDismissed((d) => { const n = new Set(d); n.delete(i); return n })
    save(next)
  }
  const removeLast = () => {
    if (rows.length <= 1) return
    const before = entry.sets
    const next = rows.slice(0, -1)
    save(next)
    if (hasSetData(toSet(rows[rows.length - 1], mode))) toast({ text: `Usunięta seria ${rows.length}`, undo: () => { setRows(rows); data.updateEntry(entry.id, { sets: before }) } })
  }
  const correct = (i: number, kg: number) => save(rows.map((r, j) => (j === i ? { ...r, kg: fmtNum(kg) } : r)))

  // T4: szybki wpis zapisuje się sam (Enter albo wyjście z pola), bez „Wstaw”
  const quickRes = quick.trim() ? parseQuick(quick, mode) : null
  const applyQuick = () => {
    if (!quickRes?.sets) return
    save(quickRes.sets.map(toRow))
    setDismissed(new Set())
    setQuick('')
  }

  const setVariant = (v: string | null) => data.updateEntry(entry.id, { variant: v })
  const toggleEvent = (ev: string) =>
    data.updateEntry(entry.id, { events: entry.events.includes(ev) ? entry.events.filter((x) => x !== ev) : [...entry.events, ev] })
  const setMode = (m: 'sets' | 'text') => data.updateEntry(entry.id, { mode: m })
  const saveText = () => text !== (entry.text ?? '') && data.updateEntry(entry.id, { text })
  const swap = async (name: string) => {
    setSwapTo(null)
    if (!name.trim()) return
    const now = await data.swapExercise(entry.id, name.trim())
    if (now.id !== entry.id) location.hash = `#/s/${sessionId}/e/${now.id}`
  }

  const rowsH = history ?? []
  const measure = pickMeasure(rowsH, mode, exercise?.counterweight, exercise?.levels)
  const points = progressPoints(rowsH.slice(0, 8), measure, exercise?.levels)
  const lastLine = prev ? `${prevSession ? sessionLabel(prevSession) : 'ostatnio'}: ${prev.mode === 'text' ? prev.text ?? '' : doneSets(prev.sets).map(fmtSetLong).join(' · ')}` : 'pierwszy raz'
  const planLine = slot?.alt ? `w miejsce: ${allNames?.get(planned!.exerciseId)?.name ?? '—'}` : planShort(planned)
  const allVariants = [...new Set([...(variants ?? []), ...(entry.variant ? [entry.variant] : [])])]
  const base = mode === 'weight' && !exercise?.counterweight ? maxBase(rowsH) : null
  const moreOpen = textMode || !!entry.note.trim() || entry.events.some((e) => e !== 'Skip')

  return (
    <div className="stack" style={{ maxWidth: 560 }}>
      <a className="back" href={`#/s/${sessionId}`}>‹ {session.dayName}</a>
      <h1 style={{ marginBottom: 0 }}>{exercise?.name ?? entry.nameSnapshot ?? entry.exerciseId}</h1>
      {exercise && (
        <div className="sub">Zapis: {modeShort(exercise.mode)} · <button className="linkbtn acc" onClick={() => setModeOpen(true)}>Zapisujesz inaczej? Zmień sposób zapisu</button></div>
      )}
      {entry.swappedFrom && (
        <div className="line">
          <span className="sub">zamiast: {entry.swappedFrom}</span>
          <button className="linkbtn acc" onClick={() => swap(entry.swappedFrom!)}>przywróć z planu</button>
        </div>
      )}
      {closed && <div className="callout">Poprawiasz sesję z {sessionLabel(session)}. Poprzednia wersja zostaje w historii zmian.</div>}

      <div className="panel stack" style={{ gap: 4, padding: '10px 12px' }}>
        {points.length >= 2 ? (
          <>
            <div className="row sub"><span>{MEASURES[measure].label}, {points.length} sesji</span><a href={`#/historia/c/${encodeURIComponent(entry.exerciseId)}`}>cała historia ›</a></div>
            <ProgressChart points={points} measure={measure} levels={exercise?.levels} compact />
          </>
        ) : <a className="sub" href={`#/historia/c/${encodeURIComponent(entry.exerciseId)}`}>cała historia ›</a>}
        <div className="sub">{lastLine}</div>
        {planLine && <div className="sub">plan {planLine}</div>}
        {target && <div className="sub">{closed ? 'cel był' : 'dziś'}: <b>{target.why}</b>{entry.target && !closed ? ' · zapisany przy pierwszej serii' : ''}</div>}
      </div>
      {(planned?.note || altNote || exercise?.note) && (
        <div className="exnote">{[slot?.alt ? altNote : planned?.note, exercise?.note].filter(Boolean).join(' · ')}</div>
      )}

      <div className="line">
        <span>Wariant: <b>{entry.variant ?? 'podstawowy'}</b></span>
        <button className="linkbtn acc" onClick={() => setVariantOpen(!variantOpen)}>{variantOpen ? 'gotowe' : 'zmień'}</button>
      </div>
      {variantOpen && (
        <div className="chips">
          <button className={`chip ${!entry.variant ? 'on' : ''}`} onClick={() => setVariant(null)}>podstawowy</button>
          {allVariants.map((v) => (
            <button key={v} className={`chip ${entry.variant === v ? 'on' : ''}`} onClick={() => setVariant(v)}>{v}</button>
          ))}
          {newVariant === null ? (
            <button className="chip" onClick={() => setNewVariant('')}>+ nowy</button>
          ) : (
            <input className="field" autoFocus placeholder="np. Smith, na maszynie" value={newVariant} style={{ maxWidth: 220, minHeight: 36 }}
              onChange={(e) => setNewVariant(e.target.value)}
              onBlur={() => { if (newVariant.trim()) setVariant(newVariant.trim()); setNewVariant(null) }}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
          )}
        </div>
      )}

      {skipped && !doneSets(entry.sets).length ? (
        <div className="line"><span>Pominięte dziś</span><button className="linkbtn acc" onClick={() => toggleEvent('Skip')}>cofnij</button></div>
      ) : textMode ? (
        <div className="stack">
          <textarea className="field" autoFocus placeholder="Gdy coś idzie nieliniowo, np. „po 8 na nogę 2×12 kg, trzecia seria tylko lewa”"
            value={text} onChange={(e) => setText(e.target.value)} onBlur={saveText} />
          <div className="sub">Zapis zostaje dokładnie tak, jak go wpiszesz. <button className="linkbtn acc" onClick={() => setMode('sets')}>wróć do serii</button></div>
        </div>
      ) : (<>
        <div className="sets s3">
          <span /><span className="h">powt.</span><span className="h">{loadLabel(mode, exercise?.counterweight)}</span>
          {rows.map((r, i) => {
            const w = wm(i)
            const live = entry.sets[i]
            const sus = live?.flag === 'suspect' && !dismissed.has(i)
            const chk = sus ? checkSet(live, entry.sets.slice(0, i).filter((x) => x.kind !== 'warmup').length, prev?.sets ?? null) : null
            return (
              <Fragment key={i}>
                <span className="sub">{i + 1}</span>
                <input className="num" inputMode="numeric" enterKeyHint="next" aria-label={`Seria ${i + 1}, powtórzenia`}
                  placeholder={r.skipped ? 'pominięta' : w?.reps != null ? String(w.reps) : ''} value={r.reps} onChange={(e) => edit(i, 'reps', e.target.value)} />
                {mode === 'assist' ? (
                  <input className="num txt" list="assist-values" enterKeyHint="next" aria-label={`Seria ${i + 1}, guma`}
                    placeholder={w?.assist ?? 'guma'} value={r.assist} onChange={(e) => edit(i, 'assist', e.target.value)} />
                ) : (
                  <input className={`num ${live?.flag === 'suspect' ? 'warnb' : ''}`} inputMode="decimal" enterKeyHint="next"
                    aria-label={`Seria ${i + 1}, ${mode === 'bodyweight' ? 'dodatkowe kilogramy' : exercise?.counterweight ? 'kilogramy odciążenia' : 'kilogramy'}`}
                    placeholder={w?.kg != null ? fmtNum(w.kg) : mode === 'bodyweight' ? '—' : ''} value={r.kg} onChange={(e) => edit(i, 'kg', e.target.value)} />
                )}
                {detail && (
                  <div className="setx" style={{ gridColumn: '1 / -1', display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: -2 }}>
                    <select className="field" aria-label={`Seria ${i + 1}, typ`} style={{ width: 'auto', minHeight: 34, padding: '2px 8px' }}
                      value={r.kind ?? 'work'} onChange={(e) => setKind(i, e.target.value as SetKind)}>
                      {KINDS.map((x) => <option key={x.k} value={x.k}>{x.label}</option>)}
                    </select>
                    <span className="sub">RIR</span>
                    <input className="num" inputMode="decimal" aria-label={`Seria ${i + 1}, zapas powtórzeń (RIR)`} style={{ width: 56, minHeight: 34 }}
                      placeholder="—" value={r.rir ?? ''} onChange={(e) => edit(i, 'rir', e.target.value)} />
                  </div>
                )}
                {sus && (
                  <div className="warnbox">
                    <b>{live.reason ?? 'Nietypowa wartość.'}</b> Może literówka. Zapisane bez zmian.
                    <div className="row">
                      {chk?.suggestion != null && (
                        <button className="btn small primary" onClick={() => correct(i, chk.suggestion!)}>Popraw na {fmtNum(chk.suggestion)}</button>
                      )}
                      <button className="btn small" onClick={() => setDismissed((d) => new Set(d).add(i))}>Zostaw</button>
                    </div>
                    <div className="sub" style={{ marginTop: 6 }}>Zostawione trafi do „Wymaga uwagi”.</div>
                  </div>
                )}
              </Fragment>
            )
          })}
        </div>
        {mode === 'assist' && <datalist id="assist-values">{[...new Set([...(exercise?.levels ?? []), ...(prev ? doneSets(prev.sets) : []).map((x) => x.assist ?? '')].filter(Boolean))].map((v) => <option key={v} value={v} />)}</datalist>}
        <div className="row" style={{ justifyContent: 'flex-start' }}>
          <button className="btn" onClick={() => setRows([...rows, { ...EMPTY }])}>+ seria</button>
          <button className="btn" onClick={removeLast} disabled={rows.length <= 1}>− seria</button>
        </div>
        <button className="line" onClick={() => toggleEvent('Skip')}><span>Pomiń ćwiczenie dziś</span><span className="sub">›</span></button>
      </>)}

      <details className="morebox" open={moreOpen}>
        <summary>Więcej: szybki wpis, zapis tekstem, zamiana, zdarzenie, notatka</summary>
        <div className="stack" style={{ marginTop: 10 }}>
          {!textMode && !skipped && (
            <div className="stack quick">
              <input className="field" enterKeyHint="done" aria-label="Szybki wpis wszystkich serii"
                placeholder={mode === 'assist' ? 'szybko: 8/8/6 czerwona' : mode === 'bodyweight' ? 'szybko: 15/12/10' : 'szybko: 10×50, 8×60 albo 5/5/5 × 60'}
                value={quick} onChange={(e) => setQuick(e.target.value)} onBlur={applyQuick} onKeyDown={(e) => e.key === 'Enter' && applyQuick()} />
              {quickRes && <div className={quickRes.error ? 'sub warn' : 'sub'}>{quickRes.error ? `Nie zapisane: ${quickRes.error}` : `→ ${fmtSets(quickRes.sets!)} · zastąpi serie powyżej`}</div>}
            </div>
          )}
          {!textMode && <button className="btn ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setMode('text')}>Zapisz tekstem zamiast serii</button>}
          {!textMode && !skipped && (
            <label className="line" style={{ cursor: 'pointer' }}>
              <span>Typ serii i RIR przy seriach <span className="sub">(rozgrzewka i drop nie liczą się do celu)</span></span>
              <input type="checkbox" checked={detail} disabled={detail && !detailOn} onChange={(e) => setDetailOn(e.target.checked)} />
            </label>
          )}

          {base && <button className="line" onClick={() => setMaxOpen(true)}><span>Rozpisz dojście do 1RM</span><span className="sub">›</span></button>}

          <h3 style={{ margin: '6px 0 0' }}>Zamiana ćwiczenia</h3>
          {swapTo === null ? (
            <div className="chips">
              {swapOptions.map((x) => {
                const n = allNames?.get(x)?.name ?? x
                return <button key={x} className="chip" onClick={() => swap(n)}>{n}</button>
              })}
              <button className="chip" onClick={() => setSwapTo('')}>{swapOptions.length ? 'inne…' : 'zamień na inne…'}</button>
            </div>
          ) : (
            <div className="row" style={{ gap: 8 }}>
              <input className="field" autoFocus list="swap-exercises" placeholder="np. Bułgarski przysiad" value={swapTo}
                onChange={(e) => setSwapTo(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && swap(swapTo)} />
              <button className="btn small" onClick={() => swap(swapTo)} disabled={!swapTo.trim()}>Zamień</button>
              <button className="btn small ghost" onClick={() => setSwapTo(null)}>Anuluj</button>
              <datalist id="swap-exercises">{names?.map((n) => <option key={n} value={n} />)}</datalist>
            </div>
          )}

          <h3 style={{ margin: '6px 0 0' }}>Zdarzenie</h3>
          <div className="chips">
            {[...EVENTS, ...entry.events.filter((e) => e !== 'Skip' && !(EVENTS as readonly string[]).includes(e))].map((ev) => (
              <button key={ev} className={`chip ${entry.events.includes(ev) ? 'on' : ''}`} onClick={() => toggleEvent(ev)}>{eventLabel(ev)}</button>
            ))}
          </div>
          <h3 style={{ margin: '6px 0 0' }}>Notatka</h3>
          <textarea className="field" placeholder="Technika, samopoczucie, sprzęt…" value={note}
            onChange={(e) => setNote(e.target.value)} onBlur={() => note !== entry.note && data.updateEntry(entry.id, { note })} />
        </div>
      </details>
      {maxOpen && base && <MaxSheet base={base} onClose={() => setMaxOpen(false)} />}
      {modeOpen && exercise && <ModeSheet exercise={exercise} inSession={!closed} onClose={() => setModeOpen(false)} />}
    </div>
  )
}

/** T19: rozpiska na żądanie; nic nie zapisuje — w serie wpisujesz to, co zrobisz. */
function MaxSheet({ base, onClose }: { base: MaxBase; onClose: () => void }) {
  const plan = maxPlan(base.value)
  const weeks = base.ageDays !== null ? Math.floor(base.ageDays / 7) : null
  const warn = [
    base.ageDays === null ? 'Data tej serii jest nieznana — sprawdź, czy to aktualna forma.' : '',
    weeks !== null && weeks >= 6 ? `Ta seria jest sprzed ${weeks} tygodni. Po przerwie zacznij próby niżej.` : '',
    base.reps > MAX_GOOD_REPS ? `Szacunek z serii powyżej ${MAX_GOOD_REPS} powtórzeń bywa zawyżony.` : '',
  ].filter(Boolean)
  const head = (t: string) => <tr className="grp"><td colSpan={4}>{t}</td></tr>
  return (
    <BottomSheet title="Dojście do 1RM" aside="krok 2,5 kg" onClose={onClose}>
      <p className="sub" style={{ margin: 0 }}>
        Szac. 1RM <b>{fmtNum(Math.round(base.value))} kg</b> z serii {base.reps}×{fmtNum(base.kg)} ({sessionLabel(base.session)}), wzór Epleya.
      </p>
      {warn.map((w) => <div key={w} className="warnbox">{w}</div>)}
      <table className="maxplan">
        <tbody>
          {head('Rozgrzewka · przed nią pusty gryf albo lekka seria')}
          {plan.map((st) => (
            <Fragment key={st.n}>
              {st.n === 6 && head('Próby')}
              <tr className={st.kind}>
                <td className="n">{st.n}</td>
                <td className="kg">{fmtNum(st.kg)} kg</td>
                <td>× {st.reps}</td>
                <td className="sub">{st.kind === 'optional' ? `tylko gdy ${st.n - 1}. poszła gładko` : `${fmtNum(st.pct)}% · przerwa ${st.rest}`}</td>
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
      <p className="sub" style={{ margin: 0 }}>Rozpiska niczego nie zapisuje. W serie wpisujesz to, co zrobisz.</p>
      <button className="btn block" onClick={onClose}>Zamknij</button>
    </BottomSheet>
  )
}
