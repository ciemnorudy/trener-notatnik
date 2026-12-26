import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import type { Phase, PhaseType } from '../db'
import { parseNum } from '../logic'
import { fmtDay, today } from '../metrics'
import { GUIDELINES, PHASE_TYPES, block, typeLabel } from '../phases'
import { phaseStatusFor } from '../setup'
import { go, useToast } from '../ui'

const N0 = { kcal: '', protein: '', fat: '', carbs: '', pace: '', steps: '', strength: '', cardio: '', cardioMin: '' }

/** Liczba z polskim przecinkiem; tempo może być ujemne („−0,5”). */
function parseSigned(raw: string): number | null {
  const t = raw.trim().replace(/[−–]/g, '-').replace(',', '.')
  if (t === '' || t === '-') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/**
 * Stepper „Nowa faza” (§10.3, B20, B21): 1 rodzaj (bez domyślnego), 2 start i cel (status z daty), 3 żywienie
 * i 4 aktywność (do pominięcia), 5 podsumowanie z jawnym wyborem planu. Stan w komponencie; numer kroku w adresie,
 * więc „wstecz” przeglądarki działa jak „Wróć”. Edycja istniejącej fazy zostaje w zwykłym formularzu.
 */
export default function PhaseWizard({ step = 1, phases }: { step?: number; phases: Phase[] }) {
  const toast = useToast()
  const plans = useLiveQuery(() => data.latestPlans(), [])
  const current = useLiveQuery(() => data.currentPlan(), [])
  const measures = useLiveQuery(async () => (await data.measurementsAsc()).length, [])
  const [type, setType] = useState<PhaseType | null>(null)
  const [start, setStart] = useState(today())
  const [goal, setGoal] = useState('')
  const [n, setN] = useState(N0)
  const [intensity, setIntensity] = useState<Phase['cardioIntensity']>(null)
  const [other, setOther] = useState('')
  const [activate, setActivate] = useState(false)
  const [pick, setPick] = useState('')
  const [err, setErr] = useState<string | null>(null)
  if (!plans || current === undefined || measures === undefined) return null

  // bez rodzaju nie da się wejść dalej niż krok 1 (np. odświeżenie strony w połowie)
  const s = type ? Math.min(Math.max(step, 1), 5) : 1
  const to = (k: number) => { setErr(null); go(`/cialo/fazy/nowa/${k}`) }
  const status = phaseStatusFor(start, today())
  const ongoing = phases.find((p) => p.status === 'ongoing')
  const g = type ? GUIDELINES[type] : undefined
  const others = plans.filter((p) => (p.lineageId ?? p.id) !== (current?.lineageId ?? current?.id))
  const head = (title: string) => (
    <div className="stephead">
      <div className="row"><span className="sub">Krok {s} z 5 · {title}</span><a className="sub" href="#/cialo/fazy">Wyjdź</a></div>
      <div className="stepbar" style={{ gridTemplateColumns: 'repeat(5, 1fr)' }}>{[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= s ? 'on' : ''} />)}</div>
    </div>
  )
  const field = (k: keyof typeof N0, label: string, unit: string, hint?: string) => (
    <label className="mrow">
      <span>{label}{hint && <small className="sub"> · {hint}</small>}</span>
      <input className="num" inputMode="decimal" aria-label={`${label}, ${unit}`} value={n[k]} onChange={(e) => setN({ ...n, [k]: e.target.value })} />
      <span className="sub">{unit}</span>
    </label>
  )
  const nav = (next: () => void, opts: { skip?: () => void; label?: string; disabled?: boolean } = {}) => (
    <div className="row">
      {s > 1 ? <button className="btn ghost" onClick={() => to(s - 1)}>‹ Wróć</button> : <span />}
      <span className="row" style={{ gap: 6 }}>
        {opts.skip && <button className="btn ghost" onClick={opts.skip}>Pomiń</button>}
        <button className="btn primary" onClick={next} disabled={opts.disabled}>{opts.label ?? 'Dalej'}</button>
      </span>
    </div>
  )

  const save = async () => {
    setErr(null)
    const chosen = activate ? pick || others[0]?.lineageId || others[0]?.id || '' : ''
    try {
      await data.savePhase(null, {
        type: type!, status, start, end: null, goal,
        kcal: parseNum(n.kcal), protein: parseNum(n.protein), fat: parseNum(n.fat), carbs: parseNum(n.carbs),
        paceTarget: parseSigned(n.pace), steps: parseNum(n.steps),
        strengthPerWeek: parseNum(n.strength), cardioPerWeek: parseNum(n.cardio), cardioMin: parseNum(n.cardioMin),
        cardioIntensity: intensity, otherActivity: other, note: '',
        planId: chosen || (current ? current.lineageId ?? current.id : null),
      })
      if (chosen) await data.activatePlan(chosen)
      const closed = status === 'ongoing' && ongoing ? ` · ${typeLabel(ongoing.type)} zakończona ${fmtDay(start)}` : ''
      go('/cialo/fazy')
      toast({ text: `Faza zapisana${closed}` })
    } catch (x) {
      setErr((x as Error).message)
    }
  }

  if (s === 1) {
    return (
      <div className="stack setup" style={{ maxWidth: 520 }}>
        {head('Rodzaj')}
        <h1 style={{ margin: 0 }}>Co teraz robisz?</h1>
        <div className="chips" role="radiogroup" aria-label="Rodzaj fazy">
          {PHASE_TYPES.map((t) => <button key={t.id} role="radio" aria-checked={type === t.id} className={`chip ${type === t.id ? 'on' : ''}`} onClick={() => setType(t.id)}>{t.label}</button>)}
        </div>
        <small className="sub">{type ? `Faza to okres z jednym celem.${block(type) ? ` Blok treningowy: ${block(type)}.` : ''}` : 'Wybierz rodzaj fazy.'}</small>
        {nav(() => to(2), { disabled: !type })}
      </div>
    )
  }
  if (s === 2) {
    return (
      <div className="stack setup" style={{ maxWidth: 520 }}>
        {head('Start i cel')}
        <h1 style={{ margin: 0 }}>Od kiedy i po co?</h1>
        <label className="lbl">Start<input className="field" type="date" value={start} onChange={(e) => setStart(e.target.value)} style={{ maxWidth: 200 }} /></label>
        <small className="sub">{status === 'planned' ? 'Start w przyszłości: faza będzie planowana.' : 'Start dziś lub wcześniej: faza trwa.'} Wynik fazy liczy się od tej daty.</small>
        {status === 'ongoing' && ongoing && <div className="sub warn">Trwa już {typeLabel(ongoing.type).toLowerCase()} — po zapisie zakończy się w dniu startu tej fazy.</div>}
        <label className="lbl"><span>Cel<small> · własnymi słowami</small></span>
          <input className="field" value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="np. −4 kg, pas poniżej 82 cm" />
        </label>
        {err && <div className="warnbox" role="alert">{err}</div>}
        {nav(() => (start ? to(3) : setErr('Podaj datę startu.')))}
      </div>
    )
  }
  if (s === 3) {
    return (
      <div className="stack setup" style={{ maxWidth: 520 }}>
        {head('Żywienie')}
        <h1 style={{ margin: 0 }}>Żywienie na dzień</h1>
        <small className="sub">Opcjonalne.{g ? ` Ściąga dla fazy „${typeLabel(type!)}”: ${g.kcal}, białko ${g.protein}, tłuszcz ${g.fat}, tempo ${g.pace}.` : ''}</small>
        {field('kcal', 'Kalorie', 'kcal')}
        {field('protein', 'Białko', 'g')}
        {field('fat', 'Tłuszcz', 'g')}
        {field('carbs', 'Węglowodany', 'g')}
        {field('pace', 'Plan tempa', 'kg/tydz.', 'spadek z minusem')}
        {nav(() => to(4), { skip: () => { setN({ ...n, kcal: '', protein: '', fat: '', carbs: '', pace: '' }); to(4) } })}
      </div>
    )
  }
  if (s === 4) {
    return (
      <div className="stack setup" style={{ maxWidth: 520 }}>
        {head('Aktywność')}
        <h1 style={{ margin: 0 }}>Aktywność</h1>
        <small className="sub">Opcjonalne.{g ? ` Ściąga: ${g.activity}.` : ''}</small>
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
        {nav(() => to(5), { skip: () => { setN({ ...n, steps: '', strength: '', cardio: '', cardioMin: '' }); setIntensity(null); setOther(''); to(5) } })}
      </div>
    )
  }
  return (
    <div className="stack setup" style={{ maxWidth: 520 }}>
      {head('Podsumowanie')}
      <h1 style={{ margin: 0 }}>{typeLabel(type!)} od {fmtDay(start)}</h1>
      {goal.trim() && <div><b>Cel:</b> {goal.trim()}</div>}
      <div className="panel stack" style={{ gap: 8 }}>
        <div>{current ? <>Aktywny plan: <b>{current.name}</b>.</> : 'Nie masz aktywnego planu.'}</div>
        {others.length > 0 && (
          <label className="toggle">
            <input type="checkbox" checked={activate} onChange={(e) => setActivate(e.target.checked)} />
            <span>Po zapisie ustaw jako aktywny:{' '}
              {others.length === 1 ? <b>{others[0].name}</b> : (
                <select className="field" style={{ width: 'auto', display: 'inline-block', minHeight: 36 }} value={pick || (others[0].lineageId ?? others[0].id)}
                  onChange={(e) => { setPick(e.target.value); setActivate(true) }}>
                  {others.map((p) => <option key={p.lineageId ?? p.id} value={p.lineageId ?? p.id}>{p.name}</option>)}
                </select>
              )}
              <small> · Start zacznie podpowiadać jego treningi</small>
            </span>
          </label>
        )}
      </div>
      {measures === 0 && <div className="sub">Brak pomiaru startowego. Wynik fazy bierze się z pomiarów ciała. <a href="#/cialo/start">Dodaj</a></div>}
      {err && <div className="warnbox" role="alert">{err}</div>}
      {nav(save, { label: 'Zapisz fazę' })}
    </div>
  )
}
