import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { db, type Measurement, type Phase, type PhaseStatus, type PhaseType } from '../db'
import { fmtNum, parseNum } from '../logic'
import { fmtDay, today } from '../metrics'
import {
  CORRECTION, GUIDELINES, nutritionTimeline, type FrameRow, PHASE_TYPES, RESULT_METRICS, STATUSES, activityLine, block, macroLine, missing, ordered, result,
  signed, statusLabel, typeLabel, weeks,
} from '../phases'
import { go, useToast } from '../ui'
import { supabaseRemote } from '../remote'
import { fromContractPhaseDoc } from '../contract'
import PhaseWizard from './PhaseWizard'

export function BodyTabs({ on }: { on: 'pomiary' | 'fazy' }) {
  return (
    <div className="seg tabs2" role="tablist">
      <a role="tab" aria-selected={on === 'pomiary'} className={on === 'pomiary' ? 'on' : ''} href="#/cialo">Pomiary</a>
      <a role="tab" aria-selected={on === 'fazy'} className={on === 'fazy' ? 'on' : ''} href="#/cialo/fazy">Fazy</a>
    </div>
  )
}

const span = (p: Phase) => `${p.start ? fmtDay(p.start) : 'bez daty'}${p.end ? ` – ${fmtDay(p.end)}` : p.status === 'ongoing' ? ' – teraz' : ''}`
const wk = (w: number | null) => (w == null ? '' : `${fmtNum(w)} tyg.`)

/** Fazy i cele (parytet z zakładką „Fazy i cele”): ramy fazy, wynik z pomiarów, panel „Teraz”. Bez ocen i podpowiedzi. */
export default function Phases({ id, step }: { id?: string; step?: number }) {
  const phases = useLiveQuery(() => data.phasesAll(), [])
  const measures = useLiveQuery(() => data.measurementsAsc(), [])
  const plans = useLiveQuery(() => data.latestPlans(), [])
  if (!phases || !measures || !plans) return null
  if (id === 'nowa') return <PhaseWizard step={step} phases={phases} />
  if (id) return <PhaseForm key={id} id={id} phases={phases} />

  const list = ordered(phases)
  const now = list.find((p) => p.status === 'ongoing')
  const next = list.find((p) => p.status === 'planned')
  const day = today()

  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0 }}>Ciało</h1>
        <a className="btn primary" href="#/cialo/fazy/nowa">+ Faza</a>
      </div>
      <BodyTabs on="fazy" />

      {!phases.length && (
        <div className="panel empty">
          <p style={{ margin: 0 }}>Faza to okres z jednym celem: masa, redukcja, utrzymanie albo przerwa. Wynik (waga, pas) policzy się z pomiarów.</p>
          <a className="btn primary" href="#/cialo/fazy/nowa">Zacznij fazę</a>
        </div>
      )}

      {now && (
        <div className="panel stack" style={{ gap: 6 }}>
          <div className="row"><h2 style={{ margin: 0 }}>Teraz: {typeLabel(now.type)}</h2><a className="btn ghost small" href={`#/cialo/fazy/${now.id}`}>Edytuj</a></div>
          <div className="sub">od {now.start ? fmtDay(now.start) : '—'}{weeks(now, day) != null ? ` · ${wk(weeks(now, day))}` : ''}{block(now.type) ? ` · blok ${block(now.type)}` : ''}</div>
          {now.goal && <div><b>Cel:</b> {now.goal}</div>}
          {(now.kcal != null || macroLine(now)) && <div>{now.kcal != null ? `${now.kcal.toLocaleString('pl-PL')} kcal` : ''}{now.kcal != null && macroLine(now) ? ' · ' : ''}{macroLine(now)}</div>}
          {activityLine(now) && <div>{activityLine(now)}</div>}
          <Results phase={now} measures={measures} />
          {now.planId && <PlanLine planId={now.planId} plans={plans} />}
          {missing(now).length > 0 && <div className="sub warn">Brakuje: {missing(now).join(', ')}.</div>}
        </div>
      )}
      {next && (
        <div className="sub">Następna: <a href={`#/cialo/fazy/${next.id}`}>{typeLabel(next.type)}</a>{next.start ? ` od ${fmtDay(next.start)}` : ''}
          {missing(next).length > 0 && <> · brakuje: {missing(next).join(', ')}</>}</div>
      )}

      {list.length > 0 && (
        <div className="stack" style={{ gap: 8 }}>
          <h2 style={{ margin: '8px 0 0' }}>Wszystkie fazy</h2>
          {list.map((p) => (
            <a key={p.id} className="panel stack" href={`#/cialo/fazy/${p.id}`} style={{ gap: 4, textDecoration: 'none', color: 'inherit' }}>
              <div className="row"><b>{typeLabel(p.type)}</b><span className="sub">{statusLabel(p.status)}</span></div>
              <div className="sub">{span(p)}{weeks(p, day) != null ? ` · ${wk(weeks(p, day))}` : ''}{p.kcal != null ? ` · ${p.kcal.toLocaleString('pl-PL')} kcal` : ''}</div>
              {p.goal && <div className="sub">{p.goal}</div>}
              {p.status === 'done' && <Results phase={p} measures={measures} compact />}
            </a>
          ))}
        </div>
      )}

      <Cheatsheet />
    </div>
  )
}

/** Wynik z pomiarów (F7): start → koniec, zmiana, tempo obok planu. Data pomiaru zawsze widoczna. */
function Results({ phase, measures, compact }: { phase: Phase; measures: Measurement[]; compact?: boolean }) {
  const rows = RESULT_METRICS.map((m) => ({ m, r: result(phase, measures, m.id) })).filter((x) => x.r)
  if (!rows.length) {
    return compact ? null : <div className="sub">Wynik pojawi się, gdy będą co najmniej dwa pomiary od startu fazy.</div>
  }
  if (compact) return <div className="sub">{rows.map(({ m, r }) => `${m.label} ${signed(r!.change, m.unit)}`).join(' · ')}</div>
  return (
    <div className="sheet-wrap">
      <table className="sheet">
        <thead><tr><th></th><th>Start</th><th>{phase.status === 'ongoing' ? 'Teraz' : 'Koniec'}</th><th>Zmiana</th><th>Na tydzień</th></tr></thead>
        <tbody>
          {rows.map(({ m, r }) => (
            <tr key={m.id}>
              <th>{m.label}</th>
              <td>{fmtNum(r!.start.value)} {m.unit}<br /><small className="sub">{fmtDay(r!.start.date, false)}</small></td>
              <td>{fmtNum(r!.end.value)} {m.unit}<br /><small className="sub">{fmtDay(r!.end.date, false)}</small></td>
              <td>{signed(r!.change, m.unit)}</td>
              <td>{r!.perWeek == null ? '—' : signed(r!.perWeek, m.unit)}
                {m.id === 'waga' && phase.paceTarget != null && <><br /><small className="sub">plan {signed(phase.paceTarget, 'kg')}</small></>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function PlanLine({ planId, plans }: { planId: string; plans: Awaited<ReturnType<typeof data.latestPlans>> }) {
  const toast = useToast()
  const plan = plans.find((p) => (p.lineageId ?? p.id) === planId)
  if (!plan) return <div className="sub">Przypięty plan nie istnieje.</div>
  const active = plan.status !== 'archived' && !plan.supersededAt
  return (
    <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
      <span>Plan: <a href={`#/plan/${planId}`}>{plan.name}</a>{active ? <span className="sub"> · aktywny</span> : null}</span>
      {!active && (
        <button className="btn small" onClick={async () => { await data.activatePlan(planId); toast({ text: `Aktywny plan: ${plan.name}` }) }}>Aktywuj plan</button>
      )}
    </div>
  )
}

function Cheatsheet() {
  return (
    <details className="panel">
      <summary>Ściąga: wytyczne startowe</summary>
      <p className="sub">Punkt wyjścia z arkusza — do przeczytania, aplikacja niczego z tego nie liczy ani nie wpisuje.</p>
      <div className="sheet-wrap">
        <table className="sheet">
          <thead><tr><th>Faza</th><th>Kcal</th><th>Białko</th><th>Tłuszcz</th><th>Tempo</th><th>Aktywność</th><th>Blok</th></tr></thead>
          <tbody>
            {PHASE_TYPES.filter((t) => GUIDELINES[t.id]).map((t) => {
              const g = GUIDELINES[t.id]!
              return <tr key={t.id}><th>{t.label}</th><td>{g.kcal}</td><td>{g.protein}</td><td>{g.fat}</td><td>{g.pace}</td><td>{g.activity}</td><td>{block(t.id)}</td></tr>
            })}
          </tbody>
        </table>
      </div>
      <p className="sub">{CORRECTION}</p>
    </details>
  )
}

/** Liczba z polskim przecinkiem; tempo może być ujemne („−0,5”). */
function parseSigned(raw: string): number | null {
  const t = raw.trim().replace(/[−–]/g, '-').replace(',', '.')
  if (t === '' || t === '-') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}
const str = (v: number | null) => (v == null ? '' : fmtNum(v))

function PhaseForm({ id, phases }: { id: string | null; phases: Phase[] }) {
  const toast = useToast()
  const cur = id ? phases.find((p) => p.id === id) : undefined
  const plans = useLiveQuery(() => data.latestPlans(), []) ?? []
  const deleted = useLiveQuery(async () => (id ? !!(await db.phases.get(id))?.deletedAt : false), [id])
  const ongoing = phases.find((p) => p.status === 'ongoing' && p.id !== id)

  const [type, setType] = useState<PhaseType>(cur?.type ?? 'maintenance')
  const [status, setStatus] = useState<PhaseStatus>(cur?.status ?? (ongoing ? 'planned' : 'ongoing'))
  const [start, setStart] = useState(cur?.start ?? (cur ? '' : today()))
  const [end, setEnd] = useState(cur?.end ?? '')
  const [goal, setGoal] = useState(cur?.goal ?? '')
  const [n, setN] = useState({
    kcal: str(cur?.kcal ?? null), protein: str(cur?.protein ?? null), fat: str(cur?.fat ?? null), carbs: str(cur?.carbs ?? null),
    pace: str(cur?.paceTarget ?? null), steps: cur?.steps != null ? String(cur.steps) : '',
    strength: str(cur?.strengthPerWeek ?? null), cardio: str(cur?.cardioPerWeek ?? null), cardioMin: str(cur?.cardioMin ?? null),
  })
  const [intensity, setIntensity] = useState<Phase['cardioIntensity']>(cur?.cardioIntensity ?? null)
  const [other, setOther] = useState(cur?.otherActivity ?? '')
  const [planId, setPlanId] = useState<string>(cur?.planId ?? '')
  const [activate, setActivate] = useState(false)
  const [note, setNote] = useState(cur?.note ?? '')
  const [err, setErr] = useState<string | null>(null)
  const [sure, setSure] = useState(false)

  if (id && !cur) return <div className="panel empty">{deleted ? 'Ta faza została usunięta.' : 'Nie ma takiej fazy.'} <a href="#/cialo/fazy">Wróć</a></div>

  const g = GUIDELINES[type]
  const field = (k: keyof typeof n, label: string, unit: string, hint?: string) => (
    <label className="mrow">
      <span>{label}{hint && <small className="sub"> · {hint}</small>}</span>
      <input className="num" inputMode="decimal" aria-label={`${label}, ${unit}`} value={n[k]} onChange={(e) => setN({ ...n, [k]: e.target.value })} />
      <span className="sub">{unit}</span>
    </label>
  )

  const save = async () => {
    setErr(null)
    try {
      const saved = await data.savePhase(id, {
        type, status, start: start || null, end: end || null, goal,
        kcal: parseNum(n.kcal), protein: parseNum(n.protein), fat: parseNum(n.fat), carbs: parseNum(n.carbs),
        paceTarget: parseSigned(n.pace), steps: parseNum(n.steps),
        strengthPerWeek: parseNum(n.strength), cardioPerWeek: parseNum(n.cardio), cardioMin: parseNum(n.cardioMin),
        cardioIntensity: intensity, otherActivity: other, planId: planId || null, note,
      })
      if (activate && saved.planId) await data.activatePlan(saved.planId)
      const closed = saved.status === 'ongoing' && ongoing ? ` · ${typeLabel(ongoing.type)} zakończona ${fmtDay(saved.start!)}` : ''
      toast({ text: (id ? 'Faza poprawiona' : 'Faza zapisana') + closed })
      go('/cialo/fazy')
    } catch (x) {
      setErr((x as Error).message)
    }
  }
  const remove = async () => {
    if (!id) return
    if (!sure) { setSure(true); return }
    await data.deletePhase(id)
    toast({ text: 'Faza usunięta — ślad zostaje w historii zmian' })
    go('/cialo/fazy')
  }

  return (
    <div className="stack" style={{ maxWidth: 560 }}>
      <a className="back" href="#/cialo/fazy">‹ Fazy</a>
      <h1 style={{ margin: 0 }}>{id ? typeLabel(cur!.type) : 'Nowa faza'}</h1>

      <div className="chips" role="radiogroup" aria-label="Rodzaj fazy">
        {PHASE_TYPES.map((t) => <button key={t.id} role="radio" aria-checked={type === t.id} className={`chip ${type === t.id ? 'on' : ''}`} onClick={() => setType(t.id)}>{t.label}</button>)}
      </div>
      {g && <small className="sub">Ściąga: {g.kcal}, białko {g.protein}, tłuszcz {g.fat}, tempo {g.pace}; {g.activity}. Blok {block(type)}.</small>}

      <div className="seg modes" role="radiogroup" aria-label="Status">
        {STATUSES.map((s) => <button key={s.id} role="radio" aria-checked={status === s.id} className={status === s.id ? 'on' : ''} onClick={() => setStatus(s.id)}>{s.label}</button>)}
      </div>
      {status === 'ongoing' && ongoing && <div className="sub warn">Trwa już {typeLabel(ongoing.type).toLowerCase()} — po zapisie zakończy się w dniu startu tej fazy.</div>}

      <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        <label className="lbl">Start<input className="field" type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label>
        {status !== 'ongoing' && <label className="lbl">Koniec<input className="field" type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></label>}
      </div>
      <label className="lbl"><span>Cel fazy<small> · własnymi słowami</small></span>
        <input className="field" value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="np. −4 kg, pas poniżej 82 cm" />
      </label>

      <details className="morebox" open={Object.values(n).some((x) => x.trim()) || !!intensity || !!other.trim()}>
      <summary>Żywienie i aktywność: opcjonalne</summary>
      <div className="stack" style={{ gap: 8, marginTop: 10 }}>
        <h3 style={{ margin: 0 }}>Żywienie <span className="sub">· na dzień</span></h3>
        {field('kcal', 'Kalorie', 'kcal')}
        {field('protein', 'Białko', 'g')}
        {field('fat', 'Tłuszcz', 'g')}
        {field('carbs', 'Węglowodany', 'g')}
        {field('pace', 'Plan tempa', 'kg/tydz.', 'spadek z minusem')}
      </div>

      <div className="stack" style={{ gap: 8, marginTop: 14 }}>
        <h3 style={{ margin: 0 }}>Aktywność</h3>
        {field('steps', 'Kroki', 'na dzień')}
        {field('strength', 'Siłownia', '× tydz.')}
        {field('cardio', 'Kardio', '× tydz.')}
        {field('cardioMin', 'Jedna sesja kardio', 'min')}
        <div className="seg tabs2" role="radiogroup" aria-label="Intensywność kardio">
          {(['moderate', 'vigorous'] as const).map((v) => (
            <button key={v} role="radio" aria-checked={intensity === v} className={intensity === v ? 'on' : ''} onClick={() => setIntensity(intensity === v ? null : v)}>
              {v === 'moderate' ? 'Umiarkowane' : 'Intensywne'}
            </button>
          ))}
        </div>
        <label className="lbl"><span>Dodatkowe aktywności</span>
          <input className="field" value={other} onChange={(e) => setOther(e.target.value)} placeholder="np. rower do pracy" />
        </label>
      </div>
      </details>

      {(() => {
        const act = plans.find((p) => (p.status ?? 'active') === 'active')
        const chosenActive = !!act && (act.lineageId ?? act.id) === planId
        return (
          <div className="lbl">
            <span>Plan tej fazy<small> · {act ? `aktywny plan teraz: ${act.name}` : 'nie masz aktywnego planu'}</small></span>
            <select className="field" value={planId} onChange={(e) => { setPlanId(e.target.value); setActivate(false) }}>
              <option value="">— bez planu —</option>
              {plans.map((p) => <option key={p.lineageId ?? p.id} value={p.lineageId ?? p.id}>{p.name}</option>)}
            </select>
            {planId && !chosenActive && (
              <label className="toggle"><input type="checkbox" checked={activate} onChange={(e) => setActivate(e.target.checked)} />
                <span>Po zapisie ustaw jako aktywny: {plans.find((p) => (p.lineageId ?? p.id) === planId)?.name}</span></label>
            )}
          </div>
        )
      })()}
      <label className="lbl"><span>Uwagi</span>
        <textarea className="field" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {cur && <FrameHistory phase={cur} />}

      {err && <div className="warnbox" role="alert">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        <button className="btn primary" onClick={save}>Zapisz</button>
        <a className="btn ghost" href="#/cialo/fazy">Anuluj</a>
        {id && <button className="btn ghost danger" onClick={remove}>{sure ? 'Na pewno usunąć?' : 'Usuń fazę'}</button>}
      </div>
    </div>
  )
}

/** F2.2: oś czasu kcal, makro i planu tempa. Z serwera (wszystkie urządzenia), a bez konta lub sieci — z historii tego urządzenia. */
function FrameHistory({ phase }: { phase: Phase }) {
  const [rows, setRows] = useState<{ list: FrameRow[]; server: boolean } | null>(null)
  useEffect(() => {
    let live = true
    const pick = (p: Partial<Phase>, at: string): FrameRow =>
      ({ at, kcal: p.kcal ?? null, protein: p.protein ?? null, fat: p.fat ?? null, carbs: p.carbs ?? null, paceTarget: p.paceTarget ?? null })
    ;(async () => {
      const remote = supabaseRemote()
      try {
        if (remote && (await remote.userId())) {
          const docs = await remote.phaseRevisions(phase.id)
          if (docs.length) {
            if (live) setRows({ list: nutritionTimeline(docs.map((d) => pick(fromContractPhaseDoc(d, undefined), d.updated_at))), server: true })
            return
          }
        }
      } catch { /* bez sieci — historia lokalna */ }
      const local = await data.phaseLocalHistory(phase.id)
      const list = local.length ? local.map((r) => pick(r.phase, r.at || phase.createdAt)) : [pick(phase, phase.createdAt)]
      if (live) setRows({ list: nutritionTimeline(list), server: false })
    })()
    return () => { live = false }
  }, [phase.id, phase.rev])
  if (!rows || rows.list.length < 2) return null
  const g = (v: number | null) => (v == null ? '–' : fmtNum(v))
  return (
    <details className="panel" open>
      <summary>Zmiany ram w tej fazie ({rows.list.length - 1})</summary>
      <div className="sheet-wrap">
        <table className="sheet">
          <thead><tr><th>Od</th><th>Kcal</th><th>B / T / W</th><th>Plan tempa</th></tr></thead>
          <tbody>
            {rows.list.map((r, i) => (
              <tr key={i}><th>{fmtDay(r.at.slice(0, 10))}</th><td>{g(r.kcal)}</td><td>{g(r.protein)} / {g(r.fat)} / {g(r.carbs)}</td>
                <td>{r.paceTarget == null ? '–' : signed(r.paceTarget, 'kg')}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.server && <p className="sub">Historia z tego urządzenia. Po zalogowaniu widać zmiany ze wszystkich urządzeń.</p>}
    </details>
  )
}
