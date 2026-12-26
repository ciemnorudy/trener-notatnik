import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { db, type MeasureValue, type Measurement } from '../db'
import { LineChart, type LinePoint } from '../chart'
import { fmtNum, parseNum, plural } from '../logic'
import { GROUPS, METRICS, PROTOCOL, checkValue, customId, derived, fmtDay, metricOf, metricsIn, summary, today } from '../metrics'
import { go, useSetting, useToast } from '../ui'
import { BodyTabs } from './Phases'
import { typeLabel, weeks } from '../phases'

/** Pomiary ciała (parytet z zakładką „Pomiary”): wpis dnia pomiaru, pierwszy/ostatni/zmiana, wykres na miarę. Bez ocen. */
export default function Body({ id }: { id?: string }) {
  const list = useLiveQuery(() => data.measurementsAsc(), [])
  const phase = useLiveQuery(async () => (await data.phasesAll()).find((p) => p.status === 'ongoing') ?? null, [])
  if (!list || phase === undefined) return null
  if (id) return <MeasurementForm key={id} id={id === 'nowy' ? null : id} list={list} />

  const sum = summary(list)
  const day = (d: string) => Math.round(Date.parse(d) / 86400000)
  const charts = metricsIn(list)
    .map((metric) => ({
      metric,
      points: list.flatMap((m) => m.values.filter((v) => v.metric === metric.id).map((v): LinePoint => ({
        key: m.id, x: day(m.date), value: v.value, series: metric.label, href: `/cialo/${m.id}`,
        tip: <>{fmtDay(m.date)}{m.note ? <><br />{m.note}</> : null}</>,
      }))),
    }))
    .filter((c) => c.points.length >= 2)

  return (
    <div className="stack" style={{ maxWidth: 980 }}>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0 }}>Ciało</h1>
        <a className="btn primary" href="#/cialo/nowy">+ Pomiar</a>
      </div>
      <BodyTabs on="pomiary" />
      {phase && <div className="sub">Faza: <a href="#/cialo/fazy">{typeLabel(phase.type)}</a>{weeks(phase, today()) != null ? `, ${fmtNum(weeks(phase, today()))} tyg.` : ''}</div>}
      {!list.length && (
        <div className="panel empty">
          <p style={{ margin: 0 }}>Tu zapiszesz wagę i obwody. Możesz zacząć teraz albo po pierwszym treningu.</p>
          <a className="btn primary" href="#/cialo/start">Pomiar startowy</a>
          <br /><small className="sub">Wzrost, waga i pas — reszta, jeśli mierzysz.</small>
        </div>
      )}
      {list.length > 0 && <HeightLine list={list} />}

      {list.length > 0 && <Derived list={list} />}

      {sum.length > 0 && (
        <div className="sheet-wrap" style={{ maxWidth: 640 }}>
          <table className="sheet">
            <thead><tr><th>Miara</th><th>Pierwszy</th><th>Ostatni</th><th>Zmiana</th></tr></thead>
            <tbody>
              {sum.map((s) => {
                const d = s.last - s.first
                return (
                  <tr key={s.metric.id}>
                    <td>{s.metric.label} <span className="n">{s.metric.unit} · {plural(s.n, 'pomiar', 'pomiary', 'pomiarów')}</span></td>
                    <td>{fmtNum(s.first)}<span className="n">{fmtDay(s.firstDate, false)}</span></td>
                    <td>{fmtNum(s.last)}<span className="n">{fmtDay(s.lastDate, false)}</span></td>
                    <td>{s.n > 1 ? `${d > 0 ? '+' : d < 0 ? '−' : ''}${fmtNum(Math.abs(d))}` : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {charts.length > 0 && (
        <div className="charts">
          {charts.map((c) => (
            <div key={c.metric.id} className="panel stack" style={{ gap: 4 }}>
              <h3>{c.metric.label} <span className="sub">· {c.metric.unit}</span></h3>
              <LineChart points={c.points} unit={c.metric.unit} label={c.metric.label} compact minPad={c.metric.unit === 'kg' ? 0.5 : 1}
                xLabels={[fmtDay(list.find((m) => m.id === c.points[0].key)!.date, false), fmtDay(list.find((m) => m.id === c.points.at(-1)!.key)!.date, false)]} />
            </div>
          ))}
        </div>
      )}

      {list.length > 0 && (
        <div className="stack" style={{ maxWidth: 640 }}>
          <h2 style={{ margin: '8px 0 0' }}>Pomiary</h2>
          {[...list].reverse().map((m) => (
            <button key={m.id} className="card" onClick={() => go(`/cialo/${m.id}`)}>
              <div className="row"><span className="exn">{fmtDay(m.date)}</span><span className="sub">{plural(m.values.length, 'wynik', 'wyniki', 'wyników')}</span></div>
              <div className="prev">{m.values.map((v) => `${metricOf(v).label} ${fmtNum(v.value)} ${v.unit}`).join(' · ')}</div>
              {m.note && <div className="prev">{m.note}</div>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

interface Own { label: string; unit: string; value: string }

function MeasurementForm({ id, list }: { id: string | null; list: Measurement[] }) {
  const cur = id ? list.find((m) => m.id === id) : undefined
  const [date, setDate] = useState(cur?.date ?? today())
  const [vals, setVals] = useState<Record<string, string>>(() =>
    Object.fromEntries((cur?.values ?? []).filter((v) => !v.metric.startsWith('x_')).map((v) => [v.metric, fmtNum(v.value)])))
  const [own, setOwn] = useState<Own[]>(() =>
    (cur?.values ?? []).filter((v) => v.metric.startsWith('x_')).map((v) => ({ label: v.label ?? v.metric, unit: v.unit, value: fmtNum(v.value) })))
  const [note, setNote] = useState(cur?.note ?? '')
  const [err, setErr] = useState<string | null>(null)
  const [sure, setSure] = useState(false)
  const [moreOn, setMoreOn] = useSetting('body.moreMetrics', false)
  const toast = useToast()
  const deleted = useLiveQuery(async () => (id ? !!(await db.measurements.get(id))?.deletedAt : false), [id])

  if (id && !cur) return <div className="panel empty">{deleted ? 'Ten pomiar został usunięty.' : 'Nie ma takiego pomiaru.'} <a href="#/cialo">Wróć</a></div>

  /** Poprzedni pomiar tej miary przed datą (podpowiedź w polu i punkt odniesienia dla sygnału). */
  const prev = (metric: string): number | null => {
    const before = list.filter((m) => m.id !== id && m.date <= date)
    for (let i = before.length - 1; i >= 0; i--) {
      const v = before[i].values.find((x) => x.metric === metric)
      if (v) return v.value
    }
    return null
  }

  const save = async () => {
    setErr(null)
    const values: MeasureValue[] = [
      ...METRICS.flatMap((m) => { const v = parseNum(vals[m.id] ?? ''); return v === null ? [] : [{ metric: m.id, value: v, unit: m.unit }] }),
      ...own.flatMap((o) => {
        const v = parseNum(o.value)
        return v === null || !o.label.trim() ? [] : [{ metric: customId(o.label), value: v, unit: o.unit.trim() || '—', label: o.label.trim() }]
      }),
    ]
    try {
      await data.saveMeasurement(id, { date, values, note })
      toast({ text: id ? 'Pomiar poprawiony' : 'Pomiar zapisany' })
      go('/cialo')
    } catch (x) {
      setErr((x as Error).message)
    }
  }
  const remove = async () => {
    if (!id) return
    if (!sure) { setSure(true); return }
    await data.deleteMeasurement(id)
    toast({ text: 'Pomiar usunięty — ślad zostaje w historii zmian' })
    go('/cialo')
  }

  return (
    <div className="stack" style={{ maxWidth: 560 }}>
      <a className="back" href="#/cialo">‹ Ciało</a>
      <h1 style={{ margin: 0 }}>{id ? 'Pomiar' : 'Nowy pomiar'}</h1>
      <small className="sub">{PROTOCOL}</small>
      <label className="lbl">Data
        <input className="field" type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ maxWidth: 200 }} />
      </label>
      <small className="sub">Wystarczy waga. Pas i reszta, jeśli mierzysz.</small>
      {(() => {
        const row = (m: (typeof METRICS)[number]) => {
            const p = prev(m.id)
            const v = parseNum(vals[m.id] ?? '')
            const warn = v === null ? null : checkValue(m.id, v, p)
            return (
              <div key={m.id}>
                <label className="mrow">
                  <span>{m.label}</span>
                  <input className={`num ${warn ? 'warnb' : ''}`} inputMode="decimal" aria-label={`${m.label}, ${m.unit}`}
                    placeholder={p !== null ? fmtNum(p) : ''} value={vals[m.id] ?? ''} onChange={(e) => setVals({ ...vals, [m.id]: e.target.value })} />
                  <span className="sub">{m.unit}</span>
                </label>
                {warn && <div className="sub warn">{warn} Może literówka — zapisze się tak, jak wpiszesz.</div>}
              </div>
            )
        }
        // B19: wzrost jest w profilu (Ciało → Wzrost); w pomiarze tylko, gdy ten pomiar go już ma
        const top = METRICS.filter((m) => m.id === 'waga' || m.id === 'pas')
        const rest = METRICS.filter((m) => !top.includes(m) && (m.id !== 'wzrost' || vals.wzrost))
        const filled = rest.some((m) => (vals[m.id] ?? '').trim())
        return (
          <>
            <div className="panel stack" style={{ gap: 8 }}>{top.map(row)}</div>
            <details className="morebox" open={moreOn || filled} onToggle={(e) => { const o = (e.target as HTMLDetailsElement).open; if (o !== moreOn && !filled) setMoreOn(o) }}>
              <summary>Więcej miar ({rest.length})</summary>
              {GROUPS.filter((g) => g.id !== 'inne').map((g) => (
                <div key={g.id} className="stack" style={{ gap: 8, marginTop: 10 }}>
                  <h3 style={{ margin: 0 }}>{g.label}</h3>
                  {rest.filter((m) => m.group === g.id).map(row)}
                </div>
              ))}
            </details>
          </>
        )
      })()}
      <div className="panel stack" style={{ gap: 8 }}>
        <h3 style={{ margin: 0 }}>Inne <span className="sub">· własne miary, np. BMR z wagi</span></h3>
        {own.map((o, i) => (
          <div key={i} className="row" style={{ gap: 6 }}>
            <input className="field" placeholder="nazwa" value={o.label} onChange={(e) => setOwn(own.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
            <input className="num" inputMode="decimal" placeholder="wynik" aria-label="wynik" value={o.value} onChange={(e) => setOwn(own.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
            <input className="num txt" placeholder="jedn." aria-label="jednostka" value={o.unit} onChange={(e) => setOwn(own.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))} />
            <button className="iconbtn" aria-label="Usuń miarę" onClick={() => setOwn(own.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <button className="btn ghost small" style={{ alignSelf: 'flex-start' }} onClick={() => setOwn([...own, { label: '', unit: '', value: '' }])}>+ inna miara</button>
      </div>
      <label className="lbl"><span>Uwagi<small> · urządzenie, godzina, okoliczności</small></span>
        <textarea className="field" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {err && <div className="warnbox" role="alert">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        <button className="btn primary" onClick={save}>Zapisz</button>
        <a className="btn ghost" href="#/cialo">Anuluj</a>
        {id && <button className="btn ghost danger" onClick={remove}>{sure ? 'Na pewno usunąć?' : 'Usuń pomiar'}</button>}
      </div>
    </div>
  )
}

/** F4.7: BMI i FFMI liczone z pomiarów (wzrost w katalogu miar). Same liczby, bez kategorii. */
function Derived({ list }: { list: Measurement[] }) {
  const d = derived(list)
  const hasHeight = list.some((m) => m.values.some((v) => v.metric === 'wzrost'))
  if (!d.length) {
    return hasHeight ? null : <div className="sub">BMI i FFMI policzą się, gdy wpiszesz wzrost (raz wystarczy, wyżej).</div>
  }
  return (
    <div className="panel stack" style={{ gap: 4, maxWidth: 640 }}>
      <div className="row" style={{ justifyContent: 'flex-start', gap: 24, flexWrap: 'wrap' }}>
        {d.map((x) => <div key={x.id}><span className="sub">{x.label}</span><br /><b style={{ fontSize: 20 }}>{fmtNum(x.value)}</b></div>)}
      </div>
      <details><summary className="sub">Z czego policzone</summary>
        {d.map((x) => <div key={x.id} className="sub">{x.label}: {x.from}</div>)}
        <div className="sub">BMI = waga / wzrost². FFMI = masa beztłuszczowa / wzrost². Pomiar tkanki tłuszczowej z wagi BIA ma duży rozrzut.</div>
      </details>
    </div>
  )
}

/** B19: wzrost jako dana profilu — wpisywany raz. Zapis to pomiar z samym wzrostem (miara z kontraktu, bez nowego pola). */
function HeightLine({ list }: { list: Measurement[] }) {
  const toast = useToast()
  const cur = [...list].reverse().find((m) => m.values.some((v) => v.metric === 'wzrost'))?.values.find((v) => v.metric === 'wzrost')?.value ?? null
  const [edit, setEdit] = useState<string | null>(null)
  const save = async () => {
    const v = parseNum(edit ?? '')
    if (v === null) return setEdit(null)
    try {
      await data.saveMeasurement(null, { date: today(), values: [{ metric: 'wzrost', value: v, unit: 'cm' }], note: 'wzrost' })
      setEdit(null)
      toast({ text: `Wzrost: ${fmtNum(v)} cm` })
    } catch (x) {
      toast({ text: (x as Error).message })
    }
  }
  if (edit !== null) {
    return (
      <div className="row" style={{ justifyContent: 'flex-start', gap: 8, maxWidth: 420 }}>
        <label className="mrow" style={{ flex: 1 }}><span>Wzrost</span>
          <input className="num" inputMode="decimal" autoFocus aria-label="Wzrost, cm" value={edit} onChange={(e) => setEdit(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
          <span className="sub">cm</span>
        </label>
        <button className="btn small primary" onClick={save}>Zapisz</button>
        <button className="btn small ghost" onClick={() => setEdit(null)}>Anuluj</button>
      </div>
    )
  }
  return (
    <div className="sub">
      {cur != null ? <>Wzrost: {fmtNum(cur)} cm · </> : <>Wzrost: wpisujesz raz, z wagą da BMI i FFMI · </>}
      <button className="linkbtn acc" onClick={() => setEdit(cur != null ? fmtNum(cur) : '')}>{cur != null ? 'Zmień' : 'Wpisz wzrost'}</button>
    </div>
  )
}
