import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import type { PlanDay, PlanItem } from '../db'
import { fmtDate } from '../logic'
import { go, useToast } from '../ui'

/** Niezapisane zmiany przeżywają przejście do innej zakładki (np. do biblioteki ćwiczeń). */
const drafts = new Map<string, { name: string; days: PlanDay[] }>()

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const nextLabel = (days: PlanDay[]) => [...LETTERS].find((l) => !days.some((d) => d.name.trim().toUpperCase() === l)) ?? `${days.length + 1}`

export default function PlanEdit({ id }: { id: string }) {
  const isNew = id === 'nowy'
  const plan = useLiveQuery(async () => (isNew ? null : (await data.planById(id)) ?? null), [id])
  const current = useLiveQuery(() => data.currentPlan(), [])
  const history = useLiveQuery(async () => (isNew ? [] : data.planHistory(id)), [id], [])
  const others = useLiveQuery(async () => (await data.latestPlans()).filter((p) => (p.lineageId ?? p.id) !== id), [id], [])
  const exercises = useLiveQuery(() => data.exerciseMap(), [])
  const names = useLiveQuery(() => data.exerciseNames(), [], [])
  const [name, setName] = useState('')
  const [days, setDays] = useState<PlanDay[] | null>(null)
  const [reason, setReason] = useState('')
  const [adding, setAdding] = useState<Record<string, string>>({})
  const [open, setOpen] = useState<string | null>(null)
  const [confirmDel, setConfirmDel] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const toast = useToast()

  useEffect(() => {
    if (plan === undefined || days !== null) return
    const d = drafts.get(id)
    if (d) { setName(d.name); setDays(d.days); return }
    setName(plan?.name ?? '')
    setDays(plan ? structuredClone(plan.days) : [data.newDay('A'), data.newDay('B')])
  }, [plan, days, id])

  useEffect(() => {
    if (days === null) return
    const clean = JSON.stringify(days) === JSON.stringify(plan?.days ?? null) && name === (plan?.name ?? '')
    if (clean) drafts.delete(id)
    else drafts.set(id, { name, days })
  }, [name, days, plan, id])

  if (days === null || plan === undefined) return null
  if (!isNew && !plan) return <div className="panel empty">Nie ma takiego planu. <a href="#/plan">Wróć do planów</a></div>

  const dirty = isNew || JSON.stringify(days) !== JSON.stringify(plan?.days) || name !== plan?.name
  const active = !!plan && current?.id === plan.id
  const exName = (exId: string) => exercises?.get(exId)?.name ?? exId

  const upd = (di: number, fn: (d: PlanDay) => PlanDay) => setDays(days.map((d, i) => (i === di ? fn(structuredClone(d)) : d)))
  const updItem = (di: number, ii: number, patch: Partial<PlanItem>) =>
    upd(di, (d) => { d.items[ii] = { ...d.items[ii], ...patch }; return d })
  const moveItem = (di: number, ii: number, dir: -1 | 1) =>
    upd(di, (d) => {
      const j = ii + dir
      if (j >= 0 && j < d.items.length) [d.items[ii], d.items[j]] = [d.items[j], d.items[ii]]
      return d
    })
  const moveDay = (di: number, dir: -1 | 1) => {
    const j = di + dir
    if (j < 0 || j >= days.length) return
    const next = [...days]
    ;[next[di], next[j]] = [next[j], next[di]]
    setDays(next)
  }
  const removeDay = (di: number) => {
    if (days[di].items.length && confirmDel !== days[di].id) return setConfirmDel(days[di].id)
    setConfirmDel(null)
    setDays(days.filter((_, i) => i !== di))
  }
  const addEx = async (di: number) => {
    const n = (adding[days[di].id] ?? '').trim()
    if (!n) return
    const existed = names.some((x) => x.toLowerCase() === n.toLowerCase())
    const ex = await data.ensureExercise(n)
    upd(di, (d) => ({ ...d, items: [...d.items, { exerciseId: ex.id, sets: null, reps: null }] }))
    setAdding({ ...adding, [days[di].id]: '' })
    if (!existed) toast({ text: `Nowe ćwiczenie „${ex.name}” jest w bibliotece. Sposób zapisu ustawisz w zakładce Ćwiczenia.` })
  }
  const copyFrom = (key: string) => {
    const [pi, di] = key.split(':').map(Number)
    const src = others[pi]?.days[di]
    if (!src) return
    const copy = data.copyDay(src)
    if (days.some((d) => d.name.trim().toLowerCase() === copy.name.trim().toLowerCase())) copy.name = nextLabel(days)
    setDays([...days, copy])
  }

  const save = async () => {
    setErr(null)
    const labels = days.map((d) => d.name.trim())
    if (!name.trim()) return setErr('Nazwij plan, np. „Masa 2027” albo „FBW 3×”.')
    if (!days.length) return setErr('Plan potrzebuje co najmniej jednego treningu.')
    if (labels.some((l) => !l)) return setErr('Każdy trening potrzebuje nazwy, np. A, B albo „Push”.')
    if (new Set(labels.map((l) => l.toLowerCase())).size !== labels.length) return setErr('Nazwy treningów w planie muszą się różnić.')
    const clean = days.map((d) => ({ ...d, name: d.name.trim() }))
    const p = await data.savePlan(name, clean, reason.trim() || undefined, isNew ? null : id)
    drafts.delete(id)
    setReason('')
    if (isNew) {
      drafts.delete('nowy')
      toast({ text: p.status === 'active' ? 'Plan zapisany i aktywny' : 'Plan zapisany. Ustaw go jako aktywny, gdy zaczniesz.' })
      go(`/plan/${p.lineageId}`)
    } else {
      setDays(clean)
      toast({ text: `Zapisano wersję ${p.version}` })
    }
  }
  const discard = () => {
    drafts.delete(id)
    if (isNew) return go('/plan')
    setName(plan!.name)
    setDays(structuredClone(plan!.days))
    setErr(null)
  }

  return (
    <div className="stack" style={{ maxWidth: 980 }}>
      <a className="back" href="#/plan">‹ Plany</a>
      <input className="field title" value={name} placeholder="Nazwa planu" aria-label="Nazwa planu" onChange={(e) => setName(e.target.value)} />
      {plan && (
        <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
          {active ? <b className="tag">aktywny</b> : <span className="tag off">nieaktywny</span>}
          <span className="sub">wersja {plan.version} · {fmtDate(plan.createdAt, true)}</span>
          {!dirty && !active && <button className="btn small primary" onClick={async () => { await data.activatePlan(id); toast({ text: 'Plan jest aktywny' }) }}>Ustaw jako aktywny</button>}
          {!dirty && active && <button className="btn small ghost" onClick={() => data.deactivatePlan(id)}>Wyłącz</button>}
        </div>
      )}
      <p className="sub" style={{ margin: 0 }}>
        Treningi robisz po kolei: po {days[0]?.name || 'A'} aplikacja podpowie {days[1]?.name || 'następny'}. Serie, powtórzenia i obciążenie są opcjonalne —
        to opis planu widoczny na sali, nie podpowiedź.
      </p>

      <div className="grid2">
        {days.map((d, di) => (
          <div key={d.id} className="panel daycard">
            <div className="dayhead">
              <input className="field dayname" value={d.name} placeholder="np. A, Push, Nogi" aria-label="Nazwa treningu"
                onChange={(e) => upd(di, (x) => ({ ...x, name: e.target.value }))} />
              <button className="iconbtn" aria-label="Trening wcześniej" onClick={() => moveDay(di, -1)} disabled={di === 0}>↑</button>
              <button className="iconbtn" aria-label="Trening później" onClick={() => moveDay(di, 1)} disabled={di === days.length - 1}>↓</button>
            </div>

            {d.items.length > 0 && (
              <div className="itemrow head sub"><span>ćwiczenie</span><span>serie</span><span>powt.</span><span /></div>
            )}
            {d.items.map((it, ii) => {
              const key = `${d.id}:${ii}`
              const more = open === key
              const extra = [it.load && `obc. ${it.load}`, it.variant, it.note].filter(Boolean).join(' · ')
              return (
                <div key={key} className={`itemrow ${more ? 'open' : ''}`}>
                  <button className="exname" onClick={() => setOpen(more ? null : key)} aria-expanded={more}>
                    {exName(it.exerciseId)}
                    {extra && <small>{extra}</small>}
                  </button>
                  <input className="field" inputMode="numeric" placeholder="—" value={it.sets ?? ''} aria-label="Serie"
                    onChange={(e) => updItem(di, ii, { sets: e.target.value ? Number(e.target.value.replace(/\D/g, '')) || null : null })} />
                  <input className="field" placeholder="6–12" value={it.reps ?? ''} aria-label="Powtórzenia"
                    onChange={(e) => updItem(di, ii, { reps: e.target.value || null })} />
                  <button className="iconbtn" aria-label="Więcej" onClick={() => setOpen(more ? null : key)}>{more ? '−' : '⋯'}</button>
                  {more && (
                    <div className="itemmore">
                      <label className="lbl">Obciążenie<input className="field" placeholder="np. 85 albo fiolet" value={it.load ?? ''}
                        onChange={(e) => updItem(di, ii, { load: e.target.value || null })} /></label>
                      <label className="lbl">Wariant<input className="field" placeholder="np. Smith, z pasem" value={it.variant ?? ''}
                        onChange={(e) => updItem(di, ii, { variant: e.target.value || null })} /></label>
                      <label className="lbl wide">Notatka<input className="field" placeholder="np. pauza na dole, tempo 3-0-1" value={it.note ?? ''}
                        onChange={(e) => updItem(di, ii, { note: e.target.value || null })} /></label>
                      <div className="row wide" style={{ justifyContent: 'flex-start' }}>
                        <button className="btn small" onClick={() => moveItem(di, ii, -1)} disabled={ii === 0}>↑ wyżej</button>
                        <button className="btn small" onClick={() => moveItem(di, ii, 1)} disabled={ii === d.items.length - 1}>↓ niżej</button>
                        <button className="btn small ghost danger" onClick={() => { setOpen(null); upd(di, (x) => ({ ...x, items: x.items.filter((_, k) => k !== ii) })) }}>Usuń z treningu</button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
            {!d.items.length && <p className="sub" style={{ margin: '8px 0' }}>Dodaj pierwsze ćwiczenie — wpisz nazwę albo wybierz z listy.</p>}

            <div className="row" style={{ marginTop: 10, gap: 8 }}>
              <input className="field" list="plan-exercises" placeholder="+ ćwiczenie" value={adding[d.id] ?? ''} aria-label={`Dodaj ćwiczenie do ${d.name || 'treningu'}`}
                onChange={(e) => setAdding({ ...adding, [d.id]: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && addEx(di)} />
              <button className="btn" onClick={() => addEx(di)}>Dodaj</button>
            </div>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
              <button className="btn small ghost danger" onClick={() => removeDay(di)}>
                {confirmDel === d.id ? `Na pewno usunąć ${d.name || 'trening'}?` : 'Usuń trening'}
              </button>
            </div>
          </div>
        ))}
      </div>
      <datalist id="plan-exercises">{names.map((n) => <option key={n} value={n} />)}</datalist>

      <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        <button className="btn" onClick={() => setDays([...days, data.newDay(nextLabel(days))])}>+ Trening {nextLabel(days)}</button>
        {others.some((p) => p.days.length) && (
          <select className="field" style={{ width: 'auto' }} value="" aria-label="Skopiuj trening z innego planu" onChange={(e) => e.target.value && copyFrom(e.target.value)}>
            <option value="">Skopiuj trening z innego planu…</option>
            {others.map((p, pi) => (
              <optgroup key={p.id} label={p.name}>
                {p.days.map((d, di) => <option key={d.id} value={`${pi}:${di}`}>{d.name} ({d.items.length})</option>)}
              </optgroup>
            ))}
          </select>
        )}
      </div>

      <div className={`panel stack savebar ${dirty ? 'dirty' : ''}`} style={{ maxWidth: 560 }}>
        {!isNew && <input className="field" placeholder="Powód zmiany (opcjonalnie), np. „3 → 2 serie, zmęczenie”" value={reason} onChange={(e) => setReason(e.target.value)} />}
        {err && <div className="warnbox" role="alert">{err}</div>}
        <div className="row" style={{ justifyContent: 'flex-start' }}>
          <button className="btn primary" disabled={!dirty} onClick={save}>{isNew ? 'Zapisz plan' : `Zapisz jako wersję ${(plan?.version ?? 0) + 1}`}</button>
          {dirty && <button className="btn ghost" onClick={discard}>{isNew ? 'Anuluj' : 'Odrzuć zmiany'}</button>}
        </div>
        {!isNew && <span className="sub">Poprzednia wersja zostaje w historii. Zapisane treningi się nie zmieniają.</span>}
      </div>

      {history.length > 1 && (
        <div className="panel" style={{ maxWidth: 560 }}>
          <h3>Historia planu</h3>
          {history.map((p) => (
            <div key={p.id} className={`ver ${p.supersededAt === null ? 'cur' : ''}`}>
              v{p.version} · {fmtDate(p.createdAt, true)} · {p.days.map((d) => `${d.name} (${d.items.length})`).join(', ')}
              {p.status === 'archived' ? ' · nieaktywny' : ''}{p.reason ? ` · „${p.reason}”` : ''}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
