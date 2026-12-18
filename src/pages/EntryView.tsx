import { Fragment, useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { db, type ExerciseMode, type SetRow } from '../db'
import { EVENTS, checkSet, doneSets, fmtNum, fmtSet, fmtSets, loadLabel, parseNum, parseQuick, prescriptionLine, sessionLabel } from '../logic'
import { go, useWakeLock } from '../ui'

interface Row { reps: string; kg: string; assist: string }

const EMPTY: Row = { reps: '', kg: '', assist: '' }
const toRow = (s: SetRow): Row => ({ reps: s.reps === null ? '' : String(s.reps), kg: fmtNum(s.kg), assist: s.assist ?? '' })
/** Sposób zapisu z biblioteki decyduje, co trafia do serii (kontrakt trener.exercise/1, E4). */
const toSet = (r: Row, mode: ExerciseMode): SetRow => ({
  reps: parseNum(r.reps),
  kg: mode === 'assist' ? null : parseNum(r.kg),
  assist: mode === 'assist' && r.assist.trim() ? r.assist.trim() : null,
})

export default function EntryView({ sessionId, entryId }: { sessionId: string; entryId: string }) {
  const entry = useLiveQuery(() => db.entries.get(entryId), [entryId])
  const session = useLiveQuery(() => db.sessions.get(sessionId), [sessionId])
  const exercise = useLiveQuery(async () => (entry ? db.exercises.get(entry.exerciseId) : undefined), [entry?.exerciseId])
  const prev = useLiveQuery(async () => (entry ? (await data.previousEntry(entry.exerciseId, entry.sortKey)) ?? null : undefined), [entry?.exerciseId, entry?.sortKey])
  const prevSession = useLiveQuery(async () => (prev ? db.sessions.get(prev.sessionId) : undefined), [prev?.sessionId])
  const variants = useLiveQuery(async () => {
    if (!entry) return []
    const all = await db.entries.where('exerciseId').equals(entry.exerciseId).toArray()
    return [...new Set(all.map((e) => e.variant).filter((v): v is string => !!v))].sort()
  }, [entry?.exerciseId])
  /** Pozycja planu dla tego miejsca: wprost albo przez alternatywę (Q3) — wtedy bez obciążenia z planu. */
  const slot = useLiveQuery(async () => {
    if (!session?.planId || !entry) return null
    const plan = await db.plans.get(session.planId)
    const items = plan?.days.find((d) => d.id === session.dayId)?.items ?? []
    const main = items.find((i) => i.exerciseId === entry.exerciseId)
    if (main) return { item: main, alt: false }
    const via = items.find((i) => i.alternatives?.some((a) => a.exerciseId === entry.exerciseId))
    return via ? { item: via, alt: true } : null
  }, [session?.planId, session?.dayId, entry?.exerciseId])
  const planned = slot?.item ?? null
  const altNote = slot?.alt ? planned?.alternatives?.find((a) => a.exerciseId === entry?.exerciseId)?.note ?? null : null
  const swapOptions = planned ? [planned.exerciseId, ...(planned.alternatives ?? []).map((a) => a.exerciseId)].filter((x) => x !== entry?.exerciseId) : []
  const allNames = useLiveQuery(() => data.exerciseMap(), [])

  const [rows, setRows] = useState<Row[] | null>(null)
  const [dismissed, setDismissed] = useState<Set<number>>(new Set())
  const [note, setNote] = useState('')
  const [newVariant, setNewVariant] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [swapTo, setSwapTo] = useState<string | null>(null)
  const [quick, setQuick] = useState('')
  const names = useLiveQuery(async () => (await db.exercises.toArray()).map((e) => e.name).sort(), [])
  const inited = useRef<string | null>(null)
  useWakeLock(!!session && !session.endedAt)

  useEffect(() => {
    if (!entry || prev === undefined || inited.current === entry.id) return
    inited.current = entry.id
    const n = Math.max(entry.sets.length, prev ? doneSets(prev.sets).length : 0, planned?.sets ?? 0, 1)
    const r = entry.sets.map(toRow)
    while (r.length < n) r.push({ ...EMPTY })
    setRows(r)
    setNote(entry.note)
    setText(entry.text ?? '')
  }, [entry, prev, planned])

  if (!entry || !session || rows === null) return null

  const mode: ExerciseMode = exercise?.mode ?? 'weight'
  const prevSets = prev ? doneSets(prev.sets) : []
  const ph = (i: number) => prevSets[i] ?? prevSets[prevSets.length - 1]

  const save = (next: Row[]) => {
    setRows(next)
    data.updateEntry(entry.id, { sets: next.map((r) => toSet(r, mode)) })
  }
  const edit = (i: number, field: keyof Row, value: string) => {
    const next = rows.map((r, j) => (j === i ? { ...r, [field]: value } : r))
    setDismissed((d) => { const n = new Set(d); n.delete(i); return n })
    save(next)
  }
  const fillPrev = (i: number) => {
    const p = ph(i)
    if (p) save(rows.map((r, j) => (j === i ? toRow(p) : r)))
  }
  const clearRow = (i: number) => save(rows.map((r, j) => (j === i ? { ...EMPTY } : r)))
  const quickRes = quick.trim() ? parseQuick(quick, mode) : null
  const applyQuick = () => {
    if (!quickRes?.sets) return
    save(quickRes.sets.map(toRow))
    setDismissed(new Set())
    setQuick('')
  }
  const correct = (i: number, kg: number) => save(rows.map((r, j) => (j === i ? { ...r, kg: fmtNum(kg) } : r)))

  const setVariant = (v: string | null) => data.updateEntry(entry.id, { variant: v })
  const toggleEvent = (ev: string) =>
    data.updateEntry(entry.id, { events: entry.events.includes(ev) ? entry.events.filter((x) => x !== ev) : [...entry.events, ev] })

  const textMode = entry.mode === 'text'
  const setMode = (m: 'sets' | 'text') => data.updateEntry(entry.id, { mode: m })
  const saveText = () => text !== (entry.text ?? '') && data.updateEntry(entry.id, { text })
  const doSwap = async () => {
    const to = swapTo?.trim()
    setSwapTo(null)
    if (!to) return
    const now = await data.swapExercise(entry.id, to)
    if (now.id !== entry.id) go(`/s/${sessionId}/e/${now.id}`)
  }

  const goNext = async () => {
    if (note !== entry.note) await data.updateEntry(entry.id, { note })
    await saveText()
    const list = await data.sessionEntries(sessionId)
    const idx = list.findIndex((e) => e.id === entry.id)
    const nxt = list.slice(idx + 1).concat(list.slice(0, idx)).find((e) => !doneSets(e.sets).length && !e.events.length && !(e.mode === 'text' && e.text?.trim()))
    go(nxt && !session.endedAt ? `/s/${sessionId}/e/${nxt.id}` : `/s/${sessionId}`)
  }

  const allVariants = [...new Set([...(variants ?? []), ...(entry.variant ? [entry.variant] : [])])]

  return (
    <div className="stack" style={{ maxWidth: 560 }}>
      <a className="back" href={`#/s/${sessionId}`}>‹ {session.dayName}</a>
      <h1 style={{ marginBottom: 0 }}>{exercise?.name ?? entry.nameSnapshot ?? entry.exerciseId}</h1>
      {entry.swappedFrom && <div className="sub">zamiast: {entry.swappedFrom}</div>}
      <div className="prev">
        {prev ? `poprzednio (${prevSession ? sessionLabel(prevSession) : '—'}): ${fmtSets(prev.sets)}${prev.variant ? ` · ${prev.variant}` : ''}` : 'pierwszy raz'}
        {planned && prescriptionLine(planned, !slot?.alt) ? ` · plan: ${prescriptionLine(planned, !slot?.alt)}` : ''}
        {' · '}<a href={`#/historia/c/${encodeURIComponent(entry.exerciseId)}`}>cała historia ›</a>
      </div>
      {(planned?.note || altNote || exercise?.note) && (
        <div className="exnote">{[slot?.alt ? altNote : planned?.note, exercise?.note].filter(Boolean).join(' · ')}</div>
      )}

      <div className="seg" style={{ alignSelf: 'flex-start' }}>
        <button className={!textMode ? 'on' : ''} onClick={() => setMode('sets')}>serie</button>
        <button className={textMode ? 'on' : ''} onClick={() => setMode('text')}>zapis tekstem</button>
      </div>

      {textMode ? (
        <div className="stack">
          <textarea className="field" autoFocus placeholder="Gdy coś idzie nieliniowo, np. „po 8 na nogę 2×12 kg, trzecia seria tylko lewa”"
            value={text} onChange={(e) => setText(e.target.value)} onBlur={saveText} />
          <div className="sub">Zapis zostaje dokładnie tak, jak go wpiszesz.</div>
        </div>
      ) : (<>
      <div className="stack quick">
        <div className="row" style={{ gap: 8 }}>
          <input className="field" enterKeyHint="done" aria-label="Szybki wpis wszystkich serii"
            placeholder={mode === 'assist' ? 'szybko: 8/8/6 czerwona' : mode === 'bodyweight' ? 'szybko: 15/12/10' : 'szybko: 10×50, 8×60 albo 5/5/5 × 60'}
            value={quick} onChange={(e) => setQuick(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && applyQuick()} />
          <button className="btn small" onClick={applyQuick} disabled={!quickRes?.sets}>Wstaw</button>
        </div>
        {quickRes && <div className={quickRes.error ? 'sub warn' : 'sub'}>{quickRes.error ?? `→ ${fmtSets(quickRes.sets!)} · zastąpi serie poniżej`}</div>}
      </div>
      <div className="sets" style={{ marginTop: 8 }}>
        <span className="h">#</span><span className="h">powt.</span>
        <span className="h">{loadLabel(mode, exercise?.counterweight)}</span><span className="h">poprz.</span><span />
        {rows.map((r, i) => {
          const p = ph(i)
          const live = entry.sets[i]
          const sus = live?.flag === 'suspect' && !dismissed.has(i)
          const chk = sus ? checkSet(live, i, prev?.sets ?? null) : null
          const filled = r.reps !== '' || r.kg !== '' || r.assist !== ''
          return (
            <Fragment key={i}>
              <span className="sub">{i + 1}</span>
              <input className="num" inputMode="numeric" enterKeyHint="next" aria-label={`Seria ${i + 1}, powtórzenia`}
                placeholder={p?.reps != null ? String(p.reps) : ''} value={r.reps} onChange={(e) => edit(i, 'reps', e.target.value)} />
              {mode === 'assist' ? (
                <input className="num txt" list="assist-values" enterKeyHint="next" aria-label={`Seria ${i + 1}, wspomaganie`}
                  placeholder={p?.assist ?? 'np. czerwona'} value={r.assist} onChange={(e) => edit(i, 'assist', e.target.value)} />
              ) : (
                <input className={`num ${live?.flag === 'suspect' ? 'warnb' : ''}`} inputMode="decimal" enterKeyHint="next"
                  aria-label={`Seria ${i + 1}, ${mode === 'bodyweight' ? 'dodatkowe kilogramy' : exercise?.counterweight ? 'kilogramy odciążenia' : 'kilogramy'}`}
                  placeholder={p ? (p.kg === null ? '—' : fmtNum(p.kg)) : mode === 'bodyweight' ? '—' : ''} value={r.kg} onChange={(e) => edit(i, 'kg', e.target.value)} />
              )}
              <span className="prev">{p ? fmtSet(p) : ''}</span>
              {filled ? (
                <button className="iconbtn" aria-label="Wyczyść serię" onClick={() => clearRow(i)}>×</button>
              ) : p ? (
                <button className="iconbtn" aria-label="Jak poprzednio" title="Jak poprzednio" onClick={() => fillPrev(i)}>=</button>
              ) : <span />}
              {sus && (
                <div className="warnbox">
                  <b>{live.reason ?? 'Nietypowa wartość.'}</b> Może literówka. Zapisane tak, jak wpisałeś.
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
      {mode === 'assist' && <datalist id="assist-values">{[...new Set([...(exercise?.levels ?? []), ...prevSets.map((x) => x.assist ?? '')].filter(Boolean))].map((v) => <option key={v} value={v} />)}</datalist>}
      <button className="btn ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setRows([...rows, { ...EMPTY }])}>+ seria</button>
      </>)}

      <div className="panel stack">
        <h3 style={{ margin: 0 }}>Wariant <span className="sub">(zostaje do zmiany)</span></h3>
        <div className="chips">
          <button className={`chip ${!entry.variant ? 'on' : ''}`} onClick={() => setVariant(null)}>podstawowy</button>
          {allVariants.map((v) => (
            <button key={v} className={`chip ${entry.variant === v ? 'on' : ''}`} onClick={() => setVariant(v)}>{v}</button>
          ))}
          {newVariant === null ? (
            <button className="chip" onClick={() => setNewVariant('')}>+ nowy</button>
          ) : (
            <input className="field" autoFocus placeholder="np. Smith, guma czerwona" value={newVariant} style={{ maxWidth: 220, minHeight: 36 }}
              onChange={(e) => setNewVariant(e.target.value)}
              onBlur={() => { if (newVariant.trim()) setVariant(newVariant.trim()); setNewVariant(null) }}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
          )}
        </div>
        <h3 style={{ margin: '6px 0 0' }}>Zamiana ćwiczenia</h3>
        {swapTo === null ? (
          <div className="chips">
            {swapOptions.map((x) => {
              const n = allNames?.get(x)?.name ?? x
              return <button key={x} className="chip" onClick={async () => { const now = await data.swapExercise(entry.id, n); if (now.id !== entry.id) go(`/s/${sessionId}/e/${now.id}`) }}>{n}</button>
            })}
            <button className="chip" onClick={() => setSwapTo('')}>{swapOptions.length ? 'inne…' : 'zamień na inne…'}</button>
          </div>
        ) : (
          <div className="row" style={{ gap: 8 }}>
            <input className="field" autoFocus list="swap-exercises" placeholder="np. Bułgarski przysiad" value={swapTo}
              onChange={(e) => setSwapTo(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && doSwap()} />
            <button className="btn small" onClick={doSwap} disabled={!swapTo.trim()}>Zamień</button>
            <button className="btn small ghost" onClick={() => setSwapTo(null)}>Anuluj</button>
            <datalist id="swap-exercises">{names?.map((n) => <option key={n} value={n} />)}</datalist>
          </div>
        )}
        <h3 style={{ margin: '6px 0 0' }}>Zdarzenie</h3>
        <div className="chips">
          {EVENTS.map((ev) => (
            <button key={ev} className={`chip ${entry.events.includes(ev) ? 'on' : ''}`} onClick={() => toggleEvent(ev)}>{ev}</button>
          ))}
        </div>
        <h3 style={{ margin: '6px 0 0' }}>Notatka</h3>
        <textarea className="field" placeholder="Technika, samopoczucie, sprzęt…" value={note}
          onChange={(e) => setNote(e.target.value)} onBlur={() => note !== entry.note && data.updateEntry(entry.id, { note })} />
        <div className="sub">Notatka to dane w historii. Aplikacja jej nie ocenia i nie przypomina.</div>
      </div>

      <button className="btn primary block" onClick={goNext}>Dalej</button>
    </div>
  )
}

