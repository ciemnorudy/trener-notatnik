import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { checkSet, fmtNum, parseNum, sessionTitle } from '../logic'

export default function Inbox() {
  const items = useLiveQuery(() => data.inbox(), [], [])
  const exercises = useLiveQuery(() => data.exerciseMap(), [])
  const prevs = useLiveQuery(async () => {
    const out = new Map<string, Awaited<ReturnType<typeof data.previousEntry>>>()
    for (const it of await data.inbox()) out.set(it.entry.id, await data.previousEntry(it.entry.exerciseId, it.entry.sortKey))
    return out
  }, [items.length])
  const [other, setOther] = useState<Record<string, string>>({})

  return (
    <div className="stack" style={{ maxWidth: 680 }}>
      <h1>Wymaga uwagi {items.length > 0 && <span className="badge">{items.length}</span>}</h1>
      {!items.length && <div className="panel empty">Nic nie czeka. Tu trafiają wpisy, które zostawiłeś mimo sygnału „może literówka”.</div>}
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
