import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { db, type Exercise } from '../db'
import { exercisesN, plural, prescriptionLine } from '../logic'
import { modeShort, planGaps } from '../setup'
import { go } from '../ui'
import { ModeSheet } from './SetupParts'
import { StepHead } from './Setup'

/**
 * W4 „Plan gotowy” (B11, B8): po zapisie nowego planu — sposób zapisu każdego ćwiczenia (stuknięcie zmienia),
 * braki recepty i „Zacznij trening”. Z kreatora to krok 6 z 6. Pod spodem karty „Później”: pomiar startowy i faza.
 */
export default function PlanReady({ id, fromSetup }: { id: string; fromSetup?: boolean }) {
  const plan = useLiveQuery(async () => (await data.planById(id)) ?? null, [id])
  const exs = useLiveQuery(() => data.exerciseMap(), [])
  const last = useLiveQuery(() => data.lastSession(), [])
  const later = useLiveQuery(async () => ({ measures: await db.measurements.filter((m) => !m.deletedAt).count(), phases: (await data.phasesAll()).length }), [])
  const [sheet, setSheet] = useState<Exercise | null>(null)
  if (plan === undefined || !exs || !later) return null
  if (!plan) return <div className="panel empty">Nie ma takiego planu. <a href="#/plan">Wróć do planów</a></div>

  const active = (plan.status ?? 'active') === 'active'
  const gaps = planGaps(plan.days)
  const nextId = data.nextDayId(plan, last) ?? plan.days[0]?.id
  const next = plan.days.find((d) => d.id === nextId)
  const start = async () => {
    if (!active) await data.activatePlan(id)
    const s = await data.startSession(active ? plan : await data.planById(id), next!.id)
    go(`/s/${s.id}`)
  }

  return (
    <div className="stack" style={{ maxWidth: 560 }}>
      {fromSetup ? <StepHead step={6} title="Gotowe" /> : <a className="back" href={`#/plan/${id}`}>‹ Edytor planu</a>}
      <h1 style={{ margin: 0 }}>{plan.name}: plan gotowy</h1>
      {!active && <div className="callout">Ten plan nie jest aktywny. „Zacznij trening” ustawi go jako aktywny.</div>}

      <div className="panel readylist">
        {plan.days.map((d) => d.items.length ? d.items.map((it, i) => {
          const ex = exs.get(it.exerciseId)
          const rx = prescriptionLine(it)
          return (
            <div key={`${d.id}:${i}`} className="row">
              <span><b>{d.name}</b> · {ex?.name ?? it.exerciseId}{rx ? <small className="sub"> · {rx}</small> : null}</span>
              {ex && <button className="chip" onClick={() => setSheet(ex)} aria-label={`${ex.name}: sposób zapisu ${modeShort(ex.mode)}, zmień`}>{modeShort(ex.mode)}</button>}
            </div>
          )
        }) : <div key={d.id} className="row"><span><b>{d.name}</b> · <span className="sub">bez ćwiczeń</span></span></div>)}
      </div>
      <small className="sub">Stuknij sposób zapisu, żeby go zmienić — np. podciąganie z gumą albo pompki na masie ciała.</small>

      {gaps.length > 0 && (
        <div className="callout">
          Bez recepty: {plural(gaps.length, 'ćwiczenie', 'ćwiczenia', 'ćwiczeń')} ({gaps.map((g) => exs.get(g.exerciseId)?.name ?? g.exerciseId).join(', ')}).
          Na sali nie będzie dla nich podpowiedzi — przepiszesz liczby ręcznie. <a href={`#/plan/${id}`}>Uzupełnij serie i powtórzenia</a>
        </div>
      )}

      {next && <button className="btn primary block" onClick={start}>Zacznij trening {next.name}</button>}
      <a className="btn ghost block" href={`#/plan/${id}`}>Edytuj plan</a>
      <small className="sub">Start podpowiada kolejny trening: po {plan.days[0]?.name ?? 'A'} — {plan.days[1]?.name ?? plan.days[0]?.name ?? 'A'}. {exercisesN(plan.days.reduce((n, d) => n + d.items.length, 0))} w planie.</small>

      {(later.measures === 0 || later.phases === 0) && (
        <div className="later">
          <h3 className="label" style={{ margin: '8px 0 0' }}>Później</h3>
          {later.measures === 0 && (
            <a className="card" href="#/cialo/start"><b>Pomiar startowy</b><div className="d">Waga i pas wystarczą. Trend zobaczysz od drugiego pomiaru.</div></a>
          )}
          {later.phases === 0 && (
            <a className="card" href="#/cialo/fazy/nowa"><b>Faza</b><div className="d">Masa, redukcja albo utrzymanie: okres z jednym celem.</div></a>
          )}
        </div>
      )}

      {sheet && <ModeSheet exercise={sheet} onClose={() => setSheet(null)} />}
    </div>
  )
}
