import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { db } from '../db'
import { exercisesN, fmtDate, sessionTitle } from '../logic'
import { go } from '../ui'
import { useSyncState } from '../syncEngine'

function greeting() {
  const h = new Date().getHours()
  return h < 5 ? 'Dobranoc' : h < 12 ? 'Dzień dobry' : h < 18 ? 'Cześć' : 'Dobry wieczór'
}

export default function Start() {
  const plan = useLiveQuery(() => data.currentPlan(), [])
  const open = useLiveQuery(() => data.openSession(), [])
  const last = useLiveQuery(() => data.lastSession(), [])
  const exercises = useLiveQuery(() => data.exerciseMap(), [])
  const loaded = useLiveQuery(() => db.plans.count(), [])
  const sync = useSyncState()

  if (loaded === undefined) return null

  const start = async (dayId: string | null) => {
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {})
    const s = await data.startSession(plan, dayId)
    go(`/s/${s.id}`)
  }

  const next = plan ? data.nextDayId(plan, last) : null
  const names = (ids: string[]) =>
    ids.slice(0, 3).map((id) => exercises?.get(id)?.name.toLowerCase() ?? id).join(', ') + (ids.length > 3 ? '…' : '')

  return (
    <div className="stack" style={{ maxWidth: 560 }}>
      <div className="sub">{fmtDate(new Date().toISOString(), true)}</div>
      <h1>{greeting()}</h1>

      {sync.state === 'loggedOut' && (
        <a className="hint" href="#/konto">Zaloguj się, żeby mieć te same dane na telefonie i komputerze →</a>
      )}

      {open && (
        <button className="big primary" onClick={() => go(`/s/${open.id}`)}>
          <div className="k">Wróć do sesji</div>
          <div className="d">{sessionTitle(open)} · w trakcie</div>
        </button>
      )}

      {!plan && (
        <div className="panel empty">
          <h2>Zacznij od planu</h2>
          <p>Treningi (A, B, C…) i ćwiczenia w nich. Na sali nie wpisujesz już nazw.</p>
          <a className="btn primary" href="#/plan/nowy">Utwórz plan</a>
          <p className="sub" style={{ marginTop: 18 }}>
            Masz kopię albo import historii? <a href="#/ustawienia">Wczytaj plik w Ustawieniach</a>.
          </p>
        </div>
      )}

      {plan && !open && (
        <>
          <div className="sub">
            Plan: {plan.name}
            {last ? ` · ostatnio: ${last.dayName}` : ''}
          </div>
          {plan.days.map((d) => (
            <button key={d.id} className={`big ${d.id === next ? 'primary' : ''}`} onClick={() => start(d.id)}>
              <div className="k">{d.name}</div>
              <div className="d">
                {exercisesN(d.items.length)}{d.items.length ? ' · ' + names(d.items.map((i) => i.exerciseId)) : ''}
              </div>
            </button>
          ))}
          <button className="big" onClick={() => start(null)}>
            <div className="k">Pusta sesja</div>
            <div className="d">bez planu, dodajesz ćwiczenia sam</div>
          </button>
        </>
      )}
    </div>
  )
}
