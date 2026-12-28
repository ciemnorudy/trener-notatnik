import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { db, type Entry, type Exercise, type PlanItem, type Recipe, type SetRow } from '../db'
import {
  AUTO_CLOSE_H, doneSets, eventLabel, exercisesN, fmtDate, fmtNum, fmtSet, fmtTime, incomplete, minutes,
  daysBetween, fmtSetLong, needsKg, parseNum, planShort, sameSet, sessionLabel, slotCount, suspectCount, watermark, withTodayKg, withPerSet, type Target,
} from '../logic'
import { ExerciseAdder } from './SetupParts'
import { BottomSheet, go, useSetting, useToast, useWakeLock } from '../ui'

/** recipe: recepta, z której liczy się cel (pozycja albo alternatywa z własną receptą — P5); calc: cel z reguły (P2–P4). */
interface Row {
  entry: Entry; ex?: Exercise; prev?: Entry; base?: Awaited<ReturnType<typeof data.targetBase>>; item: PlanItem | null; alt: boolean; mainName?: string
  recipe: Recipe | null; calc: Target | null
}

/** Przytrzymanie kratki (T15): ok. 0,45 s bez przesuwania palca. Zwykłe stuknięcie idzie dalej jako click. */
function useLongPress(onLong: (key: string) => void) {
  const timer = useRef(0)
  const held = useRef(false)
  const origin = useRef<{ x: number; y: number } | null>(null)
  return {
    bind: (key: string) => ({
      onPointerDown: (ev: React.PointerEvent) => {
        held.current = false
        origin.current = { x: ev.clientX, y: ev.clientY }
        clearTimeout(timer.current)
        timer.current = window.setTimeout(() => { held.current = true; navigator.vibrate?.(15); onLong(key) }, 450)
      },
      onPointerMove: (ev: React.PointerEvent) => {
        const o = origin.current
        if (o && Math.hypot(ev.clientX - o.x, ev.clientY - o.y) > 10) clearTimeout(timer.current)
      },
      onPointerUp: () => clearTimeout(timer.current),
      onPointerCancel: () => clearTimeout(timer.current),
      onContextMenu: (ev: React.MouseEvent) => ev.preventDefault(),
    }),
    /** Czy ostatni click był końcem przytrzymania (wtedy go ignorujemy). */
    consume: () => { const h = held.current; held.current = false; return h },
  }
}

export default function SessionView({ id }: { id: string }) {
  const session = useLiveQuery(() => db.sessions.get(id), [id])
  const entries = useLiveQuery(() => data.sessionEntries(id), [id], [])
  const rows = useLiveQuery(async (): Promise<Row[]> => {
    const s = await db.sessions.get(id)
    if (!s) return []
    const list = await data.sessionEntries(id)
    const exs = await data.exerciseMap()
    const items = s.planId ? (await db.plans.get(s.planId))?.days.find((d) => d.id === s.dayId)?.items ?? [] : []
    const out: Row[] = []
    for (const entry of list) {
      const main = items.find((i) => i.exerciseId === entry.exerciseId)
      const via = main ? undefined : items.find((i) => i.alternatives?.some((a) => a.exerciseId === entry.exerciseId))
      out.push({
        entry, ex: exs.get(entry.exerciseId), prev: await data.previousEntry(entry.exerciseId, s.sortKey),
        base: await data.targetBase(entry.exerciseId, s.sortKey),
        item: main ?? via ?? null, alt: !!via, mainName: via ? exs.get(via.exerciseId)?.name : undefined,
        recipe: (await data.slotFor(s, entry.exerciseId))?.recipe ?? null,
        calc: s.endedAt ? null : await data.targetFor(entry, s),
      })
    }
    return out
  }, [id, entries])
  const back = useLiveQuery(async () => {
    const s = await db.sessions.get(id)
    if (!s || s.endedAt) return null
    const prev = await data.previousSameDay(s)
    if (!prev) return null
    const inc = await data.incompleteOf(prev.id)
    return inc.length ? { session: prev, inc } : null
  }, [id])
  const [acked, setAcked] = useSetting<string[]>('incompleteAck', [])
  const [hintOff, setHintOff] = useSetting('hint.slots', false)
  const [confirmDrop, setConfirmDrop] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ row: Row; idx: number } | null>(null)
  const [edit, setEdit] = useState<{ row: Row; idx: number; reps: string; load: string } | null>(null)
  const toast = useToast()
  const lp = useLongPress((key) => {
    const [eid, i] = key.split(':')
    const row = rows?.find((r) => r.entry.id === eid)
    if (row) setMenu({ row, idx: Number(i) })
  })
  useWakeLock(!!session && !session.endedAt)

  if (session === undefined || rows === undefined) return null
  if (!session || session.deletedAt) return <div className="empty">Nie ma takiej sesji. <a href="#/">Start</a></div>

  const open = !session.endedAt
  const mode = (r: Row) => r.ex?.mode ?? 'weight'
  /** Znak wodny; w trybie kg × powt. bez ciężaru bierze kg z serii wpisanej dziś (B12). */
  /** Cel liczony od podstawy (bez deloadu i wpisów tekstem), z odciążeniem i przerwą (P0/P1 z researchu planów). */
  const toptsOf = (r: Row) => ({ counterweight: r.ex?.counterweight, daysSince: daysBetween(r.base?.startedAt, session.startedAt ?? new Date().toISOString()), note: data.skippedNote(r.base?.skipped) })
  // P3: cel zapisany przy pierwszej serii ma pierwszeństwo przed liczonym
  const targetOf = (r: Row): Target | null => (r.entry.target ? withPerSet({ ...r.entry.target }, r.calc) : r.calc)
  const wmOf = (r: Row, i: number) => withTodayKg(watermark(mode(r), r.recipe, r.base?.entry.sets ?? null, i, { ...toptsOf(r), target: targetOf(r) }), mode(r), r.entry.sets, i)
  const wmLabel = (r: Row, wm: SetRow) => (needsKg(mode(r), wm) ? `${wm.reps}×? kg` : fmtSet(wm))
  const countOf = (r: Row) => slotCount(r.recipe?.sets, r.prev ? doneSets(r.prev.sets).length : 0, r.entry.sets, targetOf(r)?.sets ?? 0)
  const nameOf = (r: Row) => r.ex?.name ?? r.entry.nameSnapshot ?? r.entry.exerciseId
  const skippedEx = (e: Entry) => e.events.includes('Skip') && !doneSets(e.sets).length

  const undoTo = (entryId: string, before: SetRow[]) => () => data.updateEntry(entryId, { sets: before })

  const openEdit = (r: Row, i: number) => {
    const cur = r.entry.sets[i]
    const has = !!cur && doneSets([cur]).length > 0
    setMenu(null)
    setEdit({ row: r, idx: i, reps: has ? String(cur.reps) : '', load: has ? (mode(r) === 'assist' ? cur.assist ?? '' : fmtNum(cur.kg)) : '' })
  }

  const tap = async (r: Row, i: number) => {
    if (lp.consume()) return
    const cur = r.entry.sets[i]
    if (cur && (doneSets([cur]).length || cur.skipped)) return setMenu({ row: r, idx: i })
    const wm = wmOf(r, i)
    // B12: bez kilogramów kratka nie zapisuje „seria 1: 6” — otwiera wpis
    if (!wm || needsKg(mode(r), wm)) return openEdit(r, i)
    const before = await data.setSlot(r.entry.id, i, wm)
    if (!hintOff) setHintOff(true)
    toast({ text: `${nameOf(r)} · seria ${i + 1}: ${fmtSet(wm)}`, undo: undoTo(r.entry.id, before) })
  }

  const saveEdit = async () => {
    if (!edit) return
    const r = edit.row, wm = wmOf(r, edit.idx)
    const reps = parseNum(edit.reps) ?? wm?.reps ?? null
    if (reps === null) return
    const set: SetRow = mode(r) === 'assist'
      ? { reps, kg: null, assist: edit.load.trim() || wm?.assist || null }
      : { reps, kg: edit.load.trim() ? parseNum(edit.load) : wm?.kg ?? null }
    const before = await data.setSlot(r.entry.id, edit.idx, set)
    setEdit(null)
    toast({ text: `${nameOf(r)} · seria ${edit.idx + 1}: ${fmtSet(set)}`, undo: undoTo(r.entry.id, before) })
  }

  const menuAct = async (act: 'skip' | 'clear') => {
    if (!menu) return
    const cur = menu.row.entry.sets[menu.idx]
    const value = act === 'skip' && !cur?.skipped ? 'skip' : null
    const before = await data.setSlot(menu.row.entry.id, menu.idx, value)
    toast({ text: `${nameOf(menu.row)} · seria ${menu.idx + 1}: ${value ? 'pominięta' : 'wyczyszczona'}`, undo: undoTo(menu.row.entry.id, before) })
    setMenu(null)
  }

  /** B9: nowe ćwiczenie dostaje sposób zapisu wybrany przy dodaniu (domyślnie kg × powt.). */
  const add = async (name: string, m: Exercise['mode'], existing: Exercise | null) => {
    if (!existing) await data.ensureExercise(name, m)
    const e = await data.addExerciseToSession(id, name)
    go(`/s/${id}/e/${e.id}`)
  }

  /** Buglog #5: powrót do ćwiczenia z planu po zamianie (wyniki zamiennika zostają przy nim). */
  const restore = async (e: Entry) => {
    if (!e.swappedFrom) return
    const back = await data.swapExercise(e.id, e.swappedFrom)
    toast({ text: back.id === e.id ? `Przywrócono: ${e.swappedFrom}` : `Dodano z powrotem: ${e.swappedFrom} — wyniki zamiennika zostają` })
  }

  const remove = async () => {
    await data.deleteSession(id)
    go('/')
    toast({ text: 'Sesja usunięta', undo: () => data.restoreSession(id) })
  }

  /** Buglog #1: koniec sesji świadomie — zapis albo porzucenie (porzucona = usunięta, z „Cofnij”). */
  const finish = async () => {
    await data.finishSession(id)
    // B14/D5: tylko gdy sesja różni się od planu — pytanie „przenieść do planu?”
    if (await data.sessionDiffs(id)) return go(`/s/${id}/po`)
    go('/')
    toast({ text: 'Sesja zapisana', undo: () => data.reopenSession(id).then(() => go(`/s/${id}`)) })
  }
  const drop = async () => {
    if (!confirmDrop) return setConfirmDrop(true)
    setConfirmDrop(false)
    await data.deleteSession(id)
    go('/')
    toast({ text: 'Sesja porzucona', undo: () => data.restoreSession(id) })
  }

  // pasek postępu (P3): każda seria sesji, kolejność dowolna
  const segs = rows.flatMap((r) => {
    const n = countOf(r)
    if (skippedEx(r.entry)) return Array<string>(n).fill('s')
    if (r.entry.mode === 'text') return Array<string>(n).fill(r.entry.text?.trim() ? 'f' : '')
    return Array.from({ length: n }, (_, i) => { const s = r.entry.sets[i]; return s?.skipped ? 's' : s && doneSets([s]).length ? 'f' : '' })
  })
  const nSets = entries.reduce((n, e) => n + (e.mode === 'text' ? 0 : doneSets(e.sets).length), 0)
  const done = entries.filter((e) => doneSets(e.sets).length > 0 || e.events.includes('Skip') || (e.mode === 'text' && !!e.text?.trim()))
  const showBack = !!back && !acked.includes(back.session.id)

  return (
    <div className="stack" style={{ maxWidth: 640 }}>
      {!open && <a className="back" href="#/historia">‹ Historia</a>}
      <div className="row" style={{ alignItems: 'baseline' }}>
        <h1 style={{ margin: 0 }}>{session.dayName}</h1>
        <span className="sub">{open && session.startedAt ? `od ${fmtTime(session.startedAt)}` : sessionLabel(session)}</span>
      </div>
      <div className="prog" role="img" aria-label={`${segs.filter((x) => x === 'f').length} z ${segs.length} serii`}>
        {segs.map((x, i) => <i key={i} className={x} />)}
      </div>

      {open && !hintOff && (
        <div className="hint row">
          <span>Stuknij kratkę: zapisze serię z podpowiedzi. Kratka „? kg” otwiera wpis ciężaru. Przytrzymaj: zmień liczby albo pomiń serię.</span>
          <button className="linkbtn" aria-label="Zamknij podpowiedź" onClick={() => setHintOff(true)}>×</button>
        </div>
      )}

      {open && showBack && back && (
        <div className="callout">
          Ostatni {back.session.dayName} ({back.session.startedAt ? fmtDate(back.session.startedAt) : sessionLabel(back.session)}):{' '}
          <b>{back.inc.map((x) => `${x.name.toLowerCase()} ${x.done} z ${x.expected} serii`).join(', ')}.</b>{' '}
          <a href={`#/s/${back.session.id}`}>Uzupełnij</a> ·{' '}
          <button className="linkbtn" onClick={() => setAcked([...acked, back.session.id])}>tak było</button>
        </div>
      )}

      {!open && session.source === 'app' && (
        <div className="panel">
          <h2>Sesja zapisana</h2>
          <div className="stat"><span>Ćwiczenia</span><b>{done.length} z {entries.length}</b></div>
          <div className="stat"><span>Serie</span><b>{nSets}</b></div>
          <div className="stat"><span>Wymaga uwagi</span><b>{suspectCount(entries)}</b></div>
          {!!minutes(session) && <div className="stat"><span>Czas</span><b>{minutes(session)} min</b></div>}
          <p className="sub">Poprawki tej sesji trafiają do historii zmian.</p>
        </div>
      )}

      {rows.map((r) => {
        const e = r.entry
        const sk = skippedEx(e)
        const inc = !open && r.recipe ? incomplete(e, r.recipe.sets) : null
        const sus = e.mode !== 'text' && e.sets.some((s) => s.flag === 'suspect')
        const plan = r.alt ? `w miejsce: ${r.mainName ?? '—'}` : planShort(r.item)
        const lastSets = r.prev ? (r.prev.mode === 'text' ? r.prev.text ?? '' : doneSets(r.prev.sets).map(fmtSetLong).join(' · ')) : ''
        const target = open ? targetOf(r) : null
        const others = e.events.filter((x) => x !== 'Skip')
        return (
          <div key={e.id} className={`card ex ${sk ? 'skipped' : ''}`}>
            <a className="ct" href={`#/s/${id}/e/${e.id}`}>
              <span className="exn">{nameOf(r)}{e.variant ? <span className="sub"> · {e.variant}</span> : null}</span>
              {sk && <span className="sub">pominięte</span>}
              {inc && <span className="pill warn">niepełne {inc.done} z {inc.expected}</span>}
              {sus && <span className="pill warn">!</span>}
              <span className="more" aria-hidden>›</span>
            </a>
            {!sk && plan && <div className="prev">{r.alt ? plan : `plan ${plan}`}</div>}
            {!sk && <div className="prev">{r.prev ? `ostatnio: ${lastSets}` : 'pierwszy raz'}</div>}
            {!sk && target && <div className="prev">dziś: {target.why}</div>}
            {e.swappedFrom && (
              <div className="prev">zamiast: {e.swappedFrom}{open && <> · <button className="linkbtn acc" onClick={() => restore(e)}>przywróć z planu</button></>}</div>
            )}
            {!sk && (e.mode === 'text' ? (
              <a className="prev" href={`#/s/${id}/e/${e.id}`}>dziś: {e.text?.trim() || 'zapis tekstem, pusty'}</a>
            ) : (
              <div className="slots">
                {Array.from({ length: countOf(r) }, (_, i) => {
                  const s = e.sets[i]
                  const wm = wmOf(r, i)
                  const isDone = !!s && doneSets([s]).length > 0
                  const cls = s?.skipped ? 'x' : !isDone ? '' : s.flag === 'suspect' ? 'w' : sameSet(s, wm) ? 'f' : 'ed'
                  const label = s?.skipped ? 'pominięta' : isDone ? fmtSet(s) : wm ? wmLabel(r, wm) : `seria ${i + 1}`
                  return (
                    <button key={i} className={`slot ${cls}`} {...lp.bind(`${e.id}:${i}`)} onClick={() => tap(r, i)}
                      aria-label={`${nameOf(r)}, seria ${i + 1}: ${isDone ? fmtSet(s) : s?.skipped ? 'pominięta' : 'pusta'}`}>
                      {label}
                    </button>
                  )
                })}
              </div>
            ))}
            {others.length > 0 && <div className="prev">{others.map(eventLabel).join(' · ')}</div>}
            {e.note && <div className="prev">„{e.note}”</div>}
          </div>
        )
      })}

      {open && <div className="sub" style={{ textAlign: 'center' }}>Sesja zamknie się sama po {AUTO_CLOSE_H} h bez wpisu.</div>}

      <div className="stack">
        <h3 style={{ margin: 0 }}>Notatka do sesji</h3>
        <textarea className="field" placeholder="np. Deload, po 3 tygodniach przerwy" value={note ?? session.note ?? ''}
          onChange={(ev) => setNote(ev.target.value)}
          onBlur={() => { if (note !== null) data.setSessionNote(id, note.trim()); setNote(null) }} />
      </div>

      <ExerciseAdder onAdd={add} placeholder="+ dodaj ćwiczenie" compact />

      <div className="sub">{exercisesN(entries.length)} · {nSets} serii</div>
      {!open && <button className="btn ghost danger" onClick={remove}>Usuń sesję</button>}
      {open && (
        <div className="panel stack">
          <button className="btn primary block" onClick={finish}>Zapisz sesję</button>
          <button className="btn ghost danger block" onClick={drop} onBlur={() => setConfirmDrop(false)}>
            {confirmDrop ? 'Na pewno porzucić? Wpisy tej sesji znikną' : 'Porzuć sesję'}
          </button>
        </div>
      )}

      {menu && (() => {
        const cur = menu.row.entry.sets[menu.idx]
        const filled = !!cur && doneSets([cur]).length > 0
        return (
          <BottomSheet title={`${nameOf(menu.row)} · seria ${menu.idx + 1}`} onClose={() => setMenu(null)}>
            <div className="menu">
              <button onClick={() => openEdit(menu.row, menu.idx)}>Zmień liczby</button>
              <button onClick={() => menuAct('skip')}>{cur?.skipped ? 'Cofnij pominięcie' : 'Pomiń serię'}</button>
              {filled && <button onClick={() => menuAct('clear')}>Wyczyść</button>}
            </div>
          </BottomSheet>
        )
      })()}

      {edit && (() => {
        const r = edit.row, wm = wmOf(r, edit.idx), m = mode(r), askKg = needsKg(m, wm) && !edit.load
        return (
          <BottomSheet title={nameOf(r)} aside={`seria ${edit.idx + 1}`} onClose={() => setEdit(null)}>
            <div className="vals">
              <label className="lbl">powtórzenia
                <input className="num" inputMode="numeric" autoFocus={!askKg} value={edit.reps} placeholder={wm?.reps != null ? String(wm.reps) : ''}
                  onChange={(ev) => setEdit({ ...edit, reps: ev.target.value })} onKeyDown={(ev) => ev.key === 'Enter' && saveEdit()} />
              </label>
              <label className="lbl">{m === 'assist' ? 'guma' : m === 'bodyweight' ? '+kg' : 'kg'}
                <input className={`num ${m === 'assist' ? 'txt' : ''}`} inputMode={m === 'assist' ? 'text' : 'decimal'} autoFocus={askKg} value={edit.load}
                  placeholder={m === 'assist' ? wm?.assist ?? 'guma' : wm?.kg != null ? fmtNum(wm.kg) : m === 'bodyweight' ? '—' : ''}
                  onChange={(ev) => setEdit({ ...edit, load: ev.target.value })} onKeyDown={(ev) => ev.key === 'Enter' && saveEdit()} />
              </label>
            </div>
            {askKg && <small className="sub">Wpisz ciężar tej serii. Kolejne kratki tej sesji podpowiedzą ten sam.</small>}
            <button className="btn primary block" onClick={saveEdit} disabled={!edit.reps.trim() && wm?.reps == null}>Zapisz</button>
          </BottomSheet>
        )
      })()}
    </div>
  )
}
