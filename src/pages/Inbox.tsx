import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { checkSet, fmtNum, parseNum, sessionTitle } from '../logic'
import { fmtDay, metricOf } from '../metrics'

export default function Inbox() {
  const items = useLiveQuery(() => data.inbox(), [], [])
  const body = useLiveQuery(() => data.measurementInbox(), [], [])
  const exercises = useLiveQuery(() => data.exerciseMap(), [])
  const prevs = useLiveQuery(async () => {
    const out = new Map<string, Awaited<ReturnType<typeof data.previousEntry>>>()
    for (const it of await data.inbox()) out.set(it.entry.id, await data.previousEntry(it.entry.exerciseId, it.entry.sortKey))
    return out
  }, [items.length])
  const [other, setOther] = useState<Record<string, string>>({})

  return (
    <div className="stack" style={{ maxWidth: 680 }}>
      <h1>Wymaga uwagi {items.length + body.length > 0 && <span className="badge">{items.length + body.length}</span>}</h1>
      {!items.length && !body.length && <div className="panel empty">Tu trafią wpisy do sprawdzenia, np. podejrzane liczby, które zapiszesz mimo sygnału „może literówka”. Na razie nic.</div>}
      {body.map(({ m, metric, value, reason }) => {
        const mt = metricOf({ metric, value, unit: '' })
        return (
          <div key={`${m.id}:${metric}`} className="panel stack">
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <b>{mt.label} · pomiar</b>
              <a className="sub" href={`#/cialo/${m.id}`}>{fmtDay(m.date)}</a>
            </div>
            <div>{reason} Popraw albo potwierdź — zapisane zostaje tak, jak wpisano.</div>
            <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
              <a className="btn small primary" href={`#/cialo/${m.id}`}>Popraw pomiar</a>
              <button className="btn small" onClick={() => data.confirmMeasurement(m.id, metric, value)}>Tak było naprawdę</button>
            </div>
          </div>
        )
      })}
      {items.map(({ entry, session, idx }) => {
        const set = entry.sets[idx]
        const prev = prevs?.get(entry.id)
        const chk = checkSet(set, idx, prev?.sets ?? null)
        const key = `${entry.id}:${idx}`
        return (
          <div key={key} className="panel stack">
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <b>{exercises?.get(entry.exerciseId)?.name ?? entry.exerciseId} · seria {idx + 1}</b>
              <a className="sub" href={`#/s/${session.id}/e/${entry.id}`}>{sessionTitle(session)}</a>
            </div>
            <div>Wpisano <b>{set.reps ?? '—'} × {set.kg === null ? '—' : `${fmtNum(set.kg)} kg`}</b>. {set.reason}</div>
            <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
              {chk.suggestion != null && (
                <button className="btn small primary" onClick={() => data.resolveSuspect(entry.id, idx, chk.suggestion!, false)}>
                  Popraw na {fmtNum(chk.suggestion)} kg
                </button>
              )}
              <button className="btn small" onClick={() => data.resolveSuspect(entry.id, idx, set.kg, true)}>Tak było naprawdę</button>
              <input className="field" inputMode="decimal" placeholder="inna wartość kg" style={{ width: 150, minHeight: 36 }}
                value={other[key] ?? ''} onChange={(e) => setOther({ ...other, [key]: e.target.value })} />
              <button className="btn small" disabled={parseNum(other[key] ?? '') === null}
                onClick={() => data.resolveSuspect(entry.id, idx, parseNum(other[key] ?? ''), false)}>Zapisz</button>
            </div>
            <div className="sub">Każda decyzja trafia do historii zmian wpisu.</div>
          </div>
        )
      })}
    </div>
  )
}
