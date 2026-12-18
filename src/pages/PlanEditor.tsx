import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { db, type PlanDay } from '../db'
import { fmtDate } from '../logic'
import { useToast } from '../ui'

export default function PlanEditor() {
  const plan = useLiveQuery(() => data.currentPlan(), [])
  const history = useLiveQuery(() => data.planHistory(), [], [])
  const exercises = useLiveQuery(() => data.exerciseMap(), [])
  const allNames = useLiveQuery(async () => (await db.exercises.toArray()).map((e) => e.name).sort(), [])
  const [name, setName] = useState('')
  const [days, setDays] = useState<PlanDay[] | null>(null)
  const [reason, setReason] = useState('')
  const [adding, setAdding] = useState<Record<string, string>>({})
  const toast = useToast()

  useEffect(() => {
    if (plan === undefined || days !== null) return
    setName(plan?.name ?? 'Mój plan')
    setDays(plan ? structuredClone(plan.days) : [data.newDay('Dzień A'), data.newDay('Dzień B')])
  }, [plan, days])

  if (days === null) return null
  const dirty = JSON.stringify(days) !== JSON.stringify(plan?.days ?? null) || name !== (plan?.name ?? '')

  const upd = (di: number, fn: (d: PlanDay) => PlanDay) => setDays(days.map((d, i) => (i === di ? fn(structuredClone(d)) : d)))
  const move = (di: number, ii: number, dir: -1 | 1) =>
    upd(di, (d) => {
      const j = ii + dir
      if (j < 0 || j >= d.items.length) return d
      ;[d.items[ii], d.items[j]] = [d.items[j], d.items[ii]]
      return d
    })
  const addEx = async (di: number) => {
    const n = (adding[days[di].id] ?? '').trim()
    if (!n) return
    const ex = await data.ensureExercise(n)
    upd(di, (d) => ({ ...d, items: [...d.items, { exerciseId: ex.id, sets: null, reps: null }] }))
    setAdding({ ...adding, [days[di].id]: '' })
  }
  const save = async () => {
    const p = await data.savePlan(name, days, reason.trim() || undefined)
    setReason('')
    toast({ text: `Zapisano plan, wersja ${p.version}` })
  }

  return (
    <div className="stack">
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0 }}>Plan</h1>
        <span className="sub">{plan ? `wersja ${plan.version} · od ${fmtDate(plan.createdAt, true)}` : 'nowy plan'}</span>
      </div>
      <input className="field" style={{ maxWidth: 420 }} value={name} onChange={(e) => setName(e.target.value)} aria-label="Nazwa planu" />
      <p className="sub" style={{ margin: 0 }}>Serie i zakres powtórzeń są opcjonalne. To opis planu widoczny przy ćwiczeniu, nie podpowiedź.</p>

      <div className="grid2">
        {days.map((d, di) => (
          <div key={d.id} className="panel">
            <div className="row">
              <input className="field" style={{ fontWeight: 700, maxWidth: 240 }} value={d.name}
                onChange={(e) => upd(di, (x) => ({ ...x, name: e.target.value }))} aria-label="Nazwa dnia" />
              <button className="btn small ghost danger" onClick={() => setDays(days.filter((_, i) => i !== di))}>Usuń dzień</button>
            </div>
            {d.items.length > 0 && (
              <div className="planrow sub" style={{ borderBottom: 'none', paddingBottom: 0 }}>
                <span>ćwiczenie</span><span>serie</span><span>powt.</span><span />
              </div>
            )}
            {d.items.map((it, ii) => (
              <div key={it.exerciseId + ii} className="planrow">
                <span className="name">{exercises?.get(it.exerciseId)?.name ?? it.exerciseId}</span>
                <input className="field" inputMode="numeric" placeholder="—" value={it.sets ?? ''} aria-label="Serie"
                  onChange={(e) => upd(di, (x) => { x.items[ii].sets = e.target.value ? Number(e.target.value) || null : null; return x })} />
                <input className="field" placeholder="np. 6–12" value={it.reps ?? ''} aria-label="Powtórzenia"
                  onChange={(e) => upd(di, (x) => { x.items[ii].reps = e.target.value || null; return x })} />
                <span style={{ display: 'flex', gap: 4 }}>
                  <button className="iconbtn" aria-label="W górę" onClick={() => move(di, ii, -1)}>↑</button>
                  <button className="iconbtn" aria-label="W dół" onClick={() => move(di, ii, 1)}>↓</button>
                  <button className="iconbtn" aria-label="Usuń" onClick={() => upd(di, (x) => ({ ...x, items: x.items.filter((_, k) => k !== ii) }))}>×</button>
                </span>
              </div>
            ))}
            <div className="row" style={{ marginTop: 10, gap: 8 }}>
              <input className="field" list="plan-exercises" placeholder="+ dodaj ćwiczenie" value={adding[d.id] ?? ''}
                onChange={(e) => setAdding({ ...adding, [d.id]: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && addEx(di)} />
              <button className="btn" onClick={() => addEx(di)}>Dodaj</button>
            </div>
          </div>
        ))}
      </div>
      <datalist id="plan-exercises">{allNames?.map((n) => <option key={n} value={n} />)}</datalist>
      <button className="btn" style={{ alignSelf: 'flex-start' }}
        onClick={() => setDays([...days, data.newDay(`Dzień ${String.fromCharCode(65 + days.length)}`)])}>+ dzień</button>

      <div className="panel stack" style={{ maxWidth: 560 }}>
        <input className="field" placeholder="Powód zmiany (opcjonalnie), np. „3 → 2 serie, zmęczenie”" value={reason} onChange={(e) => setReason(e.target.value)} />
        <button className="btn primary" disabled={!dirty || !days.length} onClick={save}>
          {plan ? `Zapisz jako wersję ${plan.version + 1}` : 'Zapisz plan'}
        </button>
        <span className="sub">Poprzednia wersja zostaje w historii planu.</span>
      </div>

      {history.length > 0 && (
        <div className="panel" style={{ maxWidth: 560 }}>
          <h3>Historia planu</h3>
          {history.map((p) => (
            <div key={p.id} className={`ver ${p.supersededAt === null ? 'cur' : ''}`}>
              v{p.version} · {fmtDate(p.createdAt, true)} · {p.days.map((d) => `${d.name} (${d.items.length})`).join(', ')}
              {p.reason ? ` · „${p.reason}”` : ''}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
