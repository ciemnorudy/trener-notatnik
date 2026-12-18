import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import type { Plan } from '../db'
import { exercisesN, fmtDate } from '../logic'
import { go, useToast } from '../ui'

export function PlanTabs({ on }: { on: 'plany' | 'cwiczenia' }) {
  return (
    <div className="seg tabs2" role="tablist">
      <a role="tab" aria-selected={on === 'plany'} className={on === 'plany' ? 'on' : ''} href="#/plan">Plany</a>
      <a role="tab" aria-selected={on === 'cwiczenia'} className={on === 'cwiczenia' ? 'on' : ''} href="#/plan/cwiczenia">Ćwiczenia</a>
    </div>
  )
}

const lineage = (p: Plan) => p.lineageId ?? p.id

export default function Plans() {
  const plans = useLiveQuery(() => data.latestPlans(), [])
  const current = useLiveQuery(() => data.currentPlan(), [])
  const toast = useToast()
  if (!plans) return null

  const activate = async (p: Plan) => {
    await data.activatePlan(lineage(p))
    toast({ text: `Aktywny plan: ${p.name}` })
  }
  const duplicate = async (p: Plan) => {
    const c = await data.duplicatePlan(lineage(p), `${p.name} (kopia)`)
    go(`/plan/${lineage(c)}`)
  }

  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <h1 style={{ margin: 0 }}>Plan</h1>
      <PlanTabs on="plany" />

      {!plans.length ? (
        <div className="panel empty">
          <h2>Nie masz jeszcze planu</h2>
          <p>Plan to treningi (A, B, C…) robione po kolei. W każdym treningu są ćwiczenia z Twojej biblioteki.</p>
          <a className="btn primary" href="#/plan/nowy">Utwórz plan</a>
        </div>
      ) : (
        <>
          <p className="sub" style={{ margin: 0 }}>
            Aktywny plan podpowiada na starcie kolejny trening. Pozostałe czekają — możesz je edytować i przełączyć w każdej chwili.
          </p>
          {plans.map((p) => {
            const active = current?.id === p.id
            return (
              <div key={p.id} className={`panel plancard ${active ? 'is-active' : ''}`}>
                <div className="row" style={{ alignItems: 'flex-start' }}>
                  <div>
                    <h2 style={{ margin: 0 }}>{p.name}</h2>
                    <div className="sub">
                      {active ? <b className="tag">aktywny</b> : <span className="tag off">nieaktywny</span>} wersja {p.version} · {fmtDate(p.createdAt, true)}
                    </div>
                  </div>
                  <a className="btn" href={`#/plan/${lineage(p)}`}>Edytuj</a>
                </div>
                {p.description && <p className="sub plandesc">{p.description}</p>}
                <div className="daylist">
                  {p.days.map((d) => (
                    <span key={d.id}><b>{d.name}</b> · {exercisesN(d.items.length)}</span>
                  ))}
                  {!p.days.length && <span className="sub">bez treningów</span>}
                </div>
                <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
                  {!active && <button className="btn small primary" onClick={() => activate(p)}>Ustaw jako aktywny</button>}
                  <button className="btn small ghost" onClick={() => duplicate(p)}>Duplikuj</button>
                </div>
              </div>
            )
          })}
          <a className="btn" style={{ alignSelf: 'flex-start' }} href="#/plan/nowy">+ Nowy plan</a>
        </>
      )}
    </div>
  )
}
