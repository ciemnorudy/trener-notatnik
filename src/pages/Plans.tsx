import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import type { Plan } from '../db'
import { exercisesN, fmtDate, slug } from '../logic'
import type { SetupDraft } from '../setup'
import { download, go, useSetting, useToast } from '../ui'
import { DRAFT_KEY } from './Setup'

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
  const [draft] = useSetting<SetupDraft | null>(DRAFT_KEY, null)
  if (!plans) return null

  /** „+ Nowy plan” przez stepper (od treningów; „skąd plan” pomijamy, bo plan już jest); szkic = dokończ szkic. */
  const newPlan = () => go(draft ? `/konfiguracja/${draft.step}${draft.step >= 4 ? `/${draft.dayIdx}` : ''}` : '/konfiguracja/3')

  const activate = async (p: Plan) => {
    await data.activatePlan(lineage(p))
    toast({ text: `Aktywny plan: ${p.name}` })
  }
  const send = async (p: Plan) => {
    const { name, doc } = await data.planFile(lineage(p))
    const fileName = `plan-${slug(name) || 'trening'}.json`
    const text = JSON.stringify(doc, null, 1)
    const file = new File([text], fileName, { type: 'application/json' })
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: `Plan: ${name}` }); return } catch (e) { if ((e as Error).name === 'AbortError') return }
    }
    download(fileName, text, 'application/json')
  }
  const load = async (f: File) => {
    try {
      const r = await data.importPlanFile(JSON.parse(await f.text()))
      const extra = r.created.length ? ` Nowe w bibliotece: ${r.created.join(', ')}.` : ''
      toast({ text: `Wczytano plan „${r.plan.name}” (${exercisesN(r.exercises)}).${extra}` })
      go(`/plan/${lineage(r.plan)}`)
    } catch (e) {
      toast({ text: e instanceof SyntaxError ? 'To nie jest plik planu.' : (e as Error).message })
    }
  }
  const loader = (
    <label className="btn" style={{ alignSelf: 'flex-start' }}>
      Wczytaj plan z pliku
      <input type="file" accept="application/json,.json" hidden
        onChange={(e) => { const f = e.target.files?.[0]; if (f) load(f); e.target.value = '' }} />
    </label>
  )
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
          <a className="btn primary" href="#/konfiguracja/2">Ułóż plan krok po kroku</a>
          <p className="sub"><a href="#/plan/nowy">albo otwórz pusty edytor planu</a></p>
          <p className="sub">Dostałeś plan od kogoś? {loader}</p>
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
                  <button className="btn small ghost" onClick={() => send(p)} title="Plik z bieżącą wersją planu — bez Twoich treningów i pomiarów">Wyślij plik</button>
                </div>
              </div>
            )
          })}
          <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
            <button className="btn" onClick={newPlan}>+ Nowy plan</button>
            <a className="sub" href="#/plan/nowy">pusty edytor</a>
            {loader}
          </div>
          <p className="sub" style={{ margin: 0 }}>
            „Wyślij plik” przekazuje sam plan (treningi, ćwiczenia, przedziały, zasady) — bez Twoich sesji i pomiarów.
            Wczytany plan to nowy, nieaktywny plan; ćwiczenia łączą się z biblioteką po nazwie.
          </p>
        </>
      )}
    </div>
  )
}
