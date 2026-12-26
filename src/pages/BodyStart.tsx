import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import type { MeasureValue } from '../db'
import { fmtNum, parseNum } from '../logic'
import { METRICS, PROTOCOL, checkValue, today } from '../metrics'
import { go, useToast } from '../ui'

/** Szkic kreatora w pamięci strony: przechodzenie między krokami (także „wstecz” przeglądarki) nic nie gubi. */
const draft: { height: string; date: string; vals: Record<string, string>; open: string[] } = { height: '', date: today(), vals: {}, open: [] }

const MORE = [
  { id: 'sklad', label: 'Skład ciała z wagi', d: '% tłuszczu, mięśnie, trzewny', metrics: ['tkanka_tluszczowa', 'masa_miesniowa', 'tluszcz_trzewny'] },
  { id: 'obwody', label: 'Obwody', d: 'biodra, klatka, ramię…', metrics: METRICS.filter((m) => m.group === 'obwody' && m.id !== 'pas').map((m) => m.id) },
]

/**
 * Stepper „Ciało na start” (§10.2, B19): 1 wzrost (wpisywany raz), 2 waga i pas, 3 więcej miar (zwinięte grupy).
 * Zapis to jeden zwykły pomiar (wzrost też jest miarą w kontrakcie) — bez nowych danych poza kontraktem.
 */
export default function BodyStart({ step = 1 }: { step?: number }) {
  const list = useLiveQuery(() => data.measurementsAsc(), [])
  const [, force] = useState(0)
  const [err, setErr] = useState<string | null>(null)
  const toast = useToast()
  if (!list) return null
  const knownHeight = [...list].reverse().find((m) => m.values.some((v) => v.metric === 'wzrost'))?.values.find((v) => v.metric === 'wzrost')?.value ?? null
  const s = knownHeight != null && step === 1 ? 2 : Math.min(Math.max(step, 1), 3)
  const set = (patch: Partial<typeof draft>) => { Object.assign(draft, patch); force((n) => n + 1) }
  const val = (id: string) => draft.vals[id] ?? ''
  const to = (n: number) => { setErr(null); go(`/cialo/start/${n}`) }
  const head = (title: string) => (
    <div className="stephead">
      <div className="row"><span className="sub">Krok {s} z 3 · {title}</span><a className="sub" href="#/cialo">Wyjdź</a></div>
      <div className="stepbar" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>{[1, 2, 3].map((i) => <i key={i} className={i <= s ? 'on' : ''} />)}</div>
    </div>
  )
  const field = (id: string) => {
    const m = METRICS.find((x) => x.id === id)!
    const v = parseNum(val(id))
    const warn = v === null ? null : checkValue(id, v, null)
    return (
      <div key={id}>
        <label className="mrow">
          <span>{m.label}</span>
          <input className={`num ${warn ? 'warnb' : ''}`} inputMode="decimal" aria-label={`${m.label}, ${m.unit}`} value={val(id)}
            onChange={(e) => set({ vals: { ...draft.vals, [id]: e.target.value } })} />
          <span className="sub">{m.unit}</span>
        </label>
        {warn && <div className="sub warn">{warn} Może literówka — zapisze się tak, jak wpiszesz.</div>}
      </div>
    )
  }

  const save = async () => {
    setErr(null)
    const ids = ['waga', 'pas', ...MORE.flatMap((g) => g.metrics)]
    const values: MeasureValue[] = ids.flatMap((id) => {
      const v = parseNum(val(id))
      const m = METRICS.find((x) => x.id === id)!
      return v === null ? [] : [{ metric: id, value: v, unit: m.unit }]
    })
    const h = parseNum(draft.height)
    if (h !== null) values.unshift({ metric: 'wzrost', value: h, unit: 'cm' })
    if (!values.length) return setErr('Wpisz co najmniej wagę albo wzrost — albo wyjdź i wróć do tego później.')
    try {
      await data.saveMeasurement(null, { date: draft.date, values, note: '' })
      Object.assign(draft, { height: '', date: today(), vals: {}, open: [] })
      go('/cialo')
      toast({ text: 'Pomiar startowy zapisany. Trend zobaczysz od drugiego pomiaru.' })
    } catch (x) {
      setErr((x as Error).message)
    }
  }

  if (s === 1) {
    const h = parseNum(draft.height)
    return (
      <div className="stack setup" style={{ maxWidth: 480 }}>
        {head('Wzrost')}
        <h1 style={{ margin: 0 }}>Ile masz wzrostu?</h1>
        <label className="mrow"><span>Wzrost</span>
          <input className="num" inputMode="decimal" autoFocus aria-label="Wzrost, cm" value={draft.height} onChange={(e) => set({ height: e.target.value })} />
          <span className="sub">cm</span>
        </label>
        {h !== null && checkValue('wzrost', h, null) && <div className="sub warn">{checkValue('wzrost', h, null)}</div>}
        <p className="sub" style={{ margin: 0 }}>Wpisujesz raz. Z wagą da BMI i FFMI.</p>
        <div className="row">
          <button className="btn ghost" onClick={() => { set({ height: '' }); to(2) }}>Pomiń</button>
          <button className="btn primary" onClick={() => to(2)}>Dalej</button>
        </div>
      </div>
    )
  }

  if (s === 2) {
    return (
      <div className="stack setup" style={{ maxWidth: 480 }}>
        {head('Waga i pas')}
        <h1 style={{ margin: 0 }}>Pomiar startowy</h1>
        {knownHeight != null && <small className="sub">Wzrost: {fmtNum(knownHeight)} cm (z wcześniejszego pomiaru).</small>}
        <label className="lbl">Data
          <input className="field" type="date" value={draft.date} onChange={(e) => set({ date: e.target.value })} style={{ maxWidth: 200 }} />
        </label>
        {field('waga')}
        {field('pas')}
        <small className="sub">Pas opcjonalnie. {PROTOCOL}</small>
        {err && <div className="warnbox" role="alert">{err}</div>}
        <div className="row">
          <button className="btn ghost" onClick={() => (knownHeight != null ? go('/cialo') : to(1))}>‹ Wróć</button>
          <span className="row" style={{ gap: 6 }}>
            <button className="btn ghost" onClick={save}>Zapisz</button>
            <button className="btn primary" onClick={() => to(3)}>Dalej</button>
          </span>
        </div>
      </div>
    )
  }

  return (
    <div className="stack setup" style={{ maxWidth: 480 }}>
      {head('Więcej miar')}
      <h1 style={{ margin: 0 }}>Mierzysz coś jeszcze?</h1>
      {MORE.map((g) => {
        const on = draft.open.includes(g.id)
        return (
          <div key={g.id} className="panel stack" style={{ gap: 8 }}>
            <button className="big" style={{ border: 'none', padding: 0 }} aria-expanded={on}
              onClick={() => set({ open: on ? draft.open.filter((x) => x !== g.id) : [...draft.open, g.id] })}>
              <div className="k" style={{ fontSize: '1.05rem' }}>{on ? '− ' : '+ '}{g.label}</div>
              <div className="d">{g.d}</div>
            </button>
            {on && g.metrics.map(field)}
          </div>
        )
      })}
      <small className="sub">Nie mierzysz? Zapisz bez tego — wrócisz do tych miar w zwykłym pomiarze.</small>
      {err && <div className="warnbox" role="alert">{err}</div>}
      <div className="row">
        <button className="btn ghost" onClick={() => to(2)}>‹ Wróć</button>
        <button className="btn primary" onClick={save}>Zapisz pomiar startowy</button>
      </div>
    </div>
  )
}
