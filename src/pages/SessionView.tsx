import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { db } from '../db'
import { doneSets, fmtSets, fmtTime, minutes, sessionLabel, suspectCount, exercisesN } from '../logic'
import { go, useToast, useWakeLock } from '../ui'

export default function SessionView({ id }: { id: string }) {
  const session = useLiveQuery(() => db.sessions.get(id), [id])
  const entries = useLiveQuery(() => data.sessionEntries(id), [id], [])
  const exercises = useLiveQuery(() => data.exerciseMap(), [])
  const prevs = useLiveQuery(
    async () => {
      const s = await db.sessions.get(id)
      if (!s) return new Map()
      const list = await data.sessionEntries(id)
      const out = new Map<string, string>()
      for (const e of list) {
        const p = await data.previousEntry(e.exerciseId, s.sortKey)
        if (p) out.set(e.id, fmtSets(p.sets) + (p.variant && p.variant !== e.variant ? ` · ${p.variant}` : ''))
      }
      return out
    },
    [id, entries.length],
  )
  const allNames = useLiveQuery(async () => (await db.exercises.toArray()).map((e) => e.name).sort(), [])
  const [adding, setAdding] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const toast = useToast()
  useWakeLock(!!session && !session.endedAt)

  if (session === undefined) return null
  if (!session || session.deletedAt) return <div className="empty">Nie ma takiej sesji. <a href="#/">Start</a></div>

  const done = entries.filter((e) => doneSets(e.sets).length > 0 || e.events.includes('Skip') || (e.mode === 'text' && !!e.text?.trim()))
  const nSets = entries.reduce((n, e) => n + (e.mode === 'text' ? 0 : doneSets(e.sets).length), 0)
  const open = !session.endedAt

  const add = async () => {
    if (!adding.trim()) return
    const e = await data.addExerciseToSession(id, adding)
    setAdding('')
    go(`/s/${id}/e/${e.id}`)
  }

  const finish = async () => {
    await data.finishSession(id)
    toast({ text: 'Sesja zakończona', undo: () => data.reopenSession(id) })
  }

  const remove = async () => {
    await data.deleteSession(id)
    go('/')
    toast({ text: 'Sesja usunięta', undo: () => data.restoreSession(id) })
  }

  return (
    <div className="stack" style={{ maxWidth: 640 }}>
      <a className="back" href={open ? '#/' : '#/historia'}>‹ {open ? 'Start' : 'Historia'}</a>
      <div className="row">
        <h1 style={{ margin: 0 }}>{session.dayName}</h1>
        {open ? <span className="pill"><span className="dot" />w trakcie</span> : <span className="pill">zakończona</span>}
      </div>
      <div className="sub">
        {sessionLabel(session)}
        {session.startedAt && ` · start ${fmtTime(session.startedAt)}`}
        {session.endedAt && session.startedAt && ` · koniec ${fmtTime(session.endedAt)}`}
        {' · '}{done.length} z {exercisesN(entries.length)} · {nSets} serii
      </div>

      {!open && session.source === 'app' && (
        <div className="panel">
          <h2>Sesja zapisana</h2>
          <div className="stat"><span>Ćwiczenia</span><b>{done.length} z {entries.length}</b></div>
          <div className="stat"><span>Serie</span><b>{nSets}</b></div>
          <div className="stat"><span>Notatki</span><b>{entries.filter((e) => e.note.trim()).length}</b></div>
          <div className="stat"><span>Wymaga uwagi</span><b>{suspectCount(entries)}</b></div>
          {minutes(session) !== null && <div className="stat"><span>Czas</span><b>{minutes(session)} min</b></div>}
          <p className="sub">Dane są w tym urządzeniu. Poprawki tej sesji trafiają do historii zmian.</p>
        </div>
      )}

      {entries.map((e) => {
        const ex = exercises?.get(e.exerciseId)
        const today = e.mode === 'text' && e.text?.trim() ? e.text.trim() : fmtSets(e.sets)
        const sus = e.mode !== 'text' && e.sets.some((s) => s.flag === 'suspect')
        return (
          <button key={e.id} className={`card ${today ? 'done' : ''}`} onClick={() => go(`/s/${id}/e/${e.id}`)}>
            <div className="row">
              <span className="exn">{ex?.name ?? e.nameSnapshot ?? e.exerciseId}{e.variant ? ` · ${e.variant}` : ''}</span>
              {sus ? <span className="pill warn">!</span> : today ? <span className="check">✓</span> : null}
            </div>
            {today ? <div className="prev">dziś: {today}</div> : e.events.length ? null : (
              <div className="prev">{prevs?.get(e.id) ? `poprzednio: ${prevs.get(e.id)}` : 'pierwszy raz'}</div>
            )}
            {e.swappedFrom && <div className="prev">zamiast: {e.swappedFrom}</div>}
            {e.events.length > 0 && <div className="prev">{e.events.join(' · ')}</div>}
            {e.note && <div className="prev">„{e.note}”</div>}
          </button>
        )
      })}

      <div className="stack">
        <h3 style={{ margin: 0 }}>Notatka do sesji</h3>
        <textarea className="field" placeholder="np. Deload, po 3 tygodniach przerwy" value={note ?? session.note ?? ''}
          onChange={(ev) => setNote(ev.target.value)}
          onBlur={() => { if (note !== null) data.setSessionNote(id, note.trim()); setNote(null) }} />
      </div>

      <div className="row" style={{ gap: 8 }}>
        <input className="field" list="all-exercises" placeholder="+ dodaj ćwiczenie" value={adding}
          onChange={(ev) => setAdding(ev.target.value)} onKeyDown={(ev) => ev.key === 'Enter' && add()} />
        <button className="btn" onClick={add} disabled={!adding.trim()}>Dodaj</button>
        <datalist id="all-exercises">{allNames?.map((n) => <option key={n} value={n} />)}</datalist>
      </div>

      {open ? (
        <button className="btn primary block" onClick={finish}>Zakończ sesję</button>
      ) : (
        <button className="btn ghost danger" onClick={remove}>Usuń sesję</button>
      )}
    </div>
  )
}
