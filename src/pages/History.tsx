import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { db, type Entry, type Session } from '../db'
import { doneSets, fmtDate, fmtSets, minutes, sessionLabel, exercisesN } from '../logic'
import { go, useSetting } from '../ui'
import { MEASURES, pickMeasure, progressPoints } from '../logic'
import ProgressChart from '../chart'

export default function History() {
  const [view, setView] = useSetting<'lista' | 'arkusz' | 'wykresy'>('historyView', 'lista')
  const sessions = useLiveQuery(() => data.sessionsDesc(), [], [])
  const entries = useLiveQuery(async () => (await db.entries.toArray()).filter((e) => !e.deletedAt), [], [])
  const hasPlan = useLiveQuery(async () => !!(await data.currentPlan()), [], true)
  const exercises = useLiveQuery(() => data.exerciseMap(), [])
  const plan = useLiveQuery(() => data.currentPlan(), [])

  const bySession = new Map<string, Entry[]>()
  for (const e of entries) bySession.set(e.sessionId, [...(bySession.get(e.sessionId) ?? []), e])

  return (
    <div className="stack">
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0 }}>Historia</h1>
        <div className="seg" role="tablist">
          <button className={view === 'lista' ? 'on' : ''} onClick={() => setView('lista')}>Lista</button>
          <button className={view === 'arkusz' ? 'on' : ''} onClick={() => setView('arkusz')}>Arkusz</button>
          <button className={view === 'wykresy' ? 'on' : ''} onClick={() => setView('wykresy')}>Wykresy</button>
        </div>
      </div>
      {!sessions.length && (
        <div className="panel empty">
          {hasPlan ? <>Tu zobaczysz zapisane treningi. Pierwszy zaczniesz na ekranie <a href="#/">Trening</a>.</>
            : <>Tu zobaczysz zapisane treningi. Najpierw ułóż plan.<br /><a className="btn primary" href="#/konfiguracja/2">Ułóż plan</a></>}
        </div>
      )}
      {view === 'wykresy' ? <Charts planOrder={plan?.days.flatMap((d) => d.items.map((it) => it.exerciseId)) ?? []} />
        : view === 'lista'
        ? <List sessions={sessions} bySession={bySession} />
        : <Sheet sessions={sessions} bySession={bySession} names={exercises} dayOrder={plan?.days.map((d) => d.name) ?? []}
            planOrder={new Map(plan?.days.flatMap((d) => d.items.map((it, i) => [it.exerciseId, i] as const)) ?? [])} />}
    </div>
  )
}

function List({ sessions, bySession }: { sessions: Session[]; bySession: Map<string, Entry[]> }) {
  const [limit, setLimit] = useState(40)
  return (
    <div className="stack" style={{ maxWidth: 640 }}>
      {sessions.slice(0, limit).map((s) => {
        const es = bySession.get(s.id) ?? []
        const nSets = es.reduce((n, e) => n + doneSets(e.sets).length, 0)
        const notes = es.filter((e) => e.note.trim()).length
        const sus = es.some((e) => e.sets.some((x) => x.flag === 'suspect'))
        return (
          <button key={s.id} className="card" onClick={() => go(`/s/${s.id}`)}>
            <div className="row">
              <span className="exn">{sessionLabel(s)} · {s.dayName}</span>
              <span className="sub">{!s.endedAt && s.source === 'app' ? 'w trakcie' : minutes(s) !== null ? `${minutes(s)} min` : s.source === 'import' ? 'import' : ''}</span>
            </div>
            <div className="prev">
              {exercisesN(es.length)} · {nSets} serii{notes ? ` · ${notes} notatki` : ''}{sus ? ' · wymaga uwagi' : ''}
            </div>
          </button>
        )
      })}
      {sessions.length > limit && <button className="btn" onClick={() => setLimit(limit + 60)}>Pokaż starsze ({sessions.length - limit})</button>}
    </div>
  )
}

function Sheet({ sessions, bySession, names, dayOrder, planOrder }: {
  sessions: Session[]; bySession: Map<string, Entry[]>; names?: Map<string, { name: string }>
  dayOrder: string[]; planOrder: Map<string, number>
}) {
  const days = [...new Set([...dayOrder, ...sessions.map((s) => s.dayName)])]
  const [day, setDay] = useSetting('sheetDay', days[0] ?? '')
  const [cols, setCols] = useSetting('sheetCols', 6)
  const active = days.includes(day) ? day : days[0]
  const picked = sessions.filter((s) => s.dayName === active).slice(0, cols).reverse()
  const exIds: string[] = []
  for (const s of picked) for (const e of bySession.get(s.id) ?? []) if (!exIds.includes(e.exerciseId)) exIds.push(e.exerciseId)
  exIds.sort((a, b) => (planOrder.get(a) ?? 99) - (planOrder.get(b) ?? 99))
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => { if (wrap.current) wrap.current.scrollLeft = wrap.current.scrollWidth }, [active, cols, picked.length])
  const head = (s: Session) => (s.startedAt ? fmtDate(s.startedAt) : `sesja ${s.sortKey + 1}`)

  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        <div className="chips">
          {days.map((d) => <button key={d} className={`chip ${d === active ? 'on' : ''}`} onClick={() => setDay(d)}>{d}</button>)}
        </div>
        <select className="field" style={{ width: 'auto' }} value={cols} onChange={(e) => setCols(Number(e.target.value))} aria-label="Liczba sesji">
          {[4, 6, 10, 20].map((n) => <option key={n} value={n}>{n} sesji</option>)}
        </select>
      </div>
      <div className="sheet-wrap" ref={wrap}>
        <table className="sheet">
          <thead>
            <tr>
              <th>Ćwiczenie</th>
              {picked.map((s) => <th key={s.id} title={sessionLabel(s)}><a href={`#/s/${s.id}`}>{head(s)}</a></th>)}
            </tr>
          </thead>
          <tbody>
            {exIds.map((id) => (
              <tr key={id}>
                <td><a href={`#/historia/c/${encodeURIComponent(id)}`}>{names?.get(id)?.name ?? id}</a>
                  {(names?.get(id) as { counterweight?: boolean } | undefined)?.counterweight && <span className="n">kg = odciążenie</span>}</td>
                {picked.map((s) => {
                  const e = (bySession.get(s.id) ?? []).find((x) => x.exerciseId === id)
                  if (!e) return <td key={s.id} className="sub">—</td>
                  const sus = e.sets.some((x) => x.flag === 'suspect')
                  const extra = [fmtSets(e.sets) ? e.variant : null, ...e.events, e.note].filter(Boolean).join(' · ')
                  return (
                    <td key={s.id} className={sus ? 'w' : ''} onClick={() => go(`/s/${s.id}/e/${e.id}`)} style={{ cursor: 'pointer' }}>
                      {fmtSets(e.sets) || <span className="sub">—</span>}
                      {extra && <span className="n">{extra}</span>}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="sub">Kliknij nazwę, żeby zobaczyć całą historię ćwiczenia, a komórkę, żeby poprawić. Poprawka zakończonej sesji trafia do historii zmian.</div>
    </div>
  )
}

/** Siatka małych wykresów: każde ćwiczenie osobno (jak zakładka „Wykresy” w arkuszu), kolejność z planu. */
function Charts({ planOrder }: { planOrder: string[] }) {
  const all = useLiveQuery(async () => {
    const [hist, ex] = await Promise.all([data.historiesByExercise(), data.exerciseMap()])
    return { hist, ex }
  }, [])
  if (!all) return null
  const rank = (id: string) => { const i = planOrder.indexOf(id); return i < 0 ? 999 : i }
  const items = [...all.hist.entries()]
    .map(([id, rows]) => {
      const e = all.ex.get(id)
      const levels = e?.mode === 'assist' ? e.levels ?? [] : []
      const measure = pickMeasure(rows, e?.mode, e?.counterweight, levels)
      return { id, name: e?.name ?? id, archived: !!e?.archivedAt, measure, levels, points: progressPoints(rows, measure, levels) }
    })
    .filter((x) => !x.archived && x.points.length >= 2)
    .sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name, 'pl'))
  if (!items.length) return <div className="panel empty">Wykres pojawi się, gdy ćwiczenie będzie miało co najmniej 2 sesje.</div>
  return (
    <div className="stack">
      <div className="charts">
        {items.map((x) => (
          <div key={x.id} className="panel stack" style={{ gap: 4 }}>
            <h3><a href={`#/historia/c/${encodeURIComponent(x.id)}`}>{x.name}</a> <span className="sub">· {[MEASURES[x.measure].label, MEASURES[x.measure].unit].filter(Boolean).join(', ')}</span></h3>
            <ProgressChart points={x.points} measure={x.measure} levels={x.levels} compact />
          </div>
        ))}
      </div>
      <div className="sub">{MEASURES.e1rm.help} Przy ćwiczeniach bez ciężaru: suma powtórzeń. Kliknij nazwę, żeby zobaczyć sesje i dane pod wykresem.</div>
    </div>
  )
}
