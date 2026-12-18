import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { db, type Exercise, type ExerciseMode } from '../db'
import { useToast } from '../ui'
import { PlanTabs } from './Plans'

export const MODES: { id: ExerciseMode; label: string; help: string }[] = [
  { id: 'weight', label: 'ciężar × powt.', help: 'Na sali wpisujesz powtórzenia i kilogramy.' },
  { id: 'bodyweight', label: 'masa ciała', help: 'Powtórzenia; kilogramy tylko, gdy dokładasz ciężar.' },
  { id: 'assist', label: 'z gumą', help: 'Powtórzenia i opis wspomagania (np. czerwona guma) zamiast kilogramów.' },
]
const modeLabel = (m?: ExerciseMode) => MODES.find((x) => x.id === (m ?? 'weight'))!.label

interface Form { name: string; mode: ExerciseMode; counterweight: boolean; defaultVariant: string; note: string }
const toForm = (e?: Exercise): Form => ({ name: e?.name ?? '', mode: e?.mode ?? 'weight', counterweight: !!e?.counterweight, defaultVariant: e?.defaultVariant ?? '', note: e?.note ?? '' })

export default function Exercises() {
  const list = useLiveQuery(() => data.exerciseList(), [])
  const usage = useLiveQuery(() => data.exerciseUsage(), [])
  const variants = useLiveQuery(async () => {
    const m = new Map<string, Set<string>>()
    for (const e of await db.entries.toArray()) if (e.variant) m.set(e.exerciseId, (m.get(e.exerciseId) ?? new Set()).add(e.variant))
    return m
  }, [])
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<string | null>(null)        // id | 'new'
  const [form, setForm] = useState<Form>(toForm())
  const [err, setErr] = useState<string | null>(null)
  const toast = useToast()
  if (!list) return null

  const query = q.trim().toLowerCase()
  const match = (e: Exercise) => !query || e.name.toLowerCase().includes(query) || (e.aliases ?? []).some((a) => a.toLowerCase().includes(query))
  const active = list.filter((e) => !e.archivedAt && match(e))
  const archived = list.filter((e) => e.archivedAt && match(e))

  const edit = (e?: Exercise) => {
    setErr(null)
    setEditing(e?.id ?? 'new')
    setForm(toForm(e ?? ({ name: q.trim() } as Exercise)))
  }
  const save = async () => {
    setErr(null)
    try {
      const ex = await data.saveExercise(editing === 'new' ? null : editing, {
        name: form.name, mode: form.mode, counterweight: form.counterweight, defaultVariant: form.defaultVariant, note: form.note,
      })
      setEditing(null)
      toast({ text: `Zapisano: ${ex.name}` })
    } catch (x) {
      setErr((x as Error).message)
    }
  }
  const archive = async (e: Exercise, on: boolean) => {
    await data.setExerciseArchived(e.id, on)
    setEditing(null)
    toast({ text: on ? `„${e.name}” w archiwum — historia zostaje` : `Przywrócono „${e.name}”` })
  }

  const editor = (e?: Exercise) => (
    <div className="panel stack exedit">
      <h2 style={{ margin: 0 }}>{e ? 'Ustawienia ćwiczenia' : 'Nowe ćwiczenie'}</h2>
      <label className="lbl">Nazwa
        <input className="field" autoFocus value={form.name} onChange={(x) => setForm({ ...form, name: x.target.value })} />
      </label>
      {e && (e.aliases ?? []).length > 0 && <small className="sub">Wcześniej: {e.aliases!.join(', ')} — te nazwy dalej trafiają w to ćwiczenie.</small>}
      <div className="lbl">Jak zapisujesz na sali
        <div className="seg modes" role="radiogroup">
          {MODES.map((m) => (
            <button key={m.id} type="button" role="radio" aria-checked={form.mode === m.id} className={form.mode === m.id ? 'on' : ''}
              onClick={() => setForm({ ...form, mode: m.id })}>{m.label}</button>
          ))}
        </div>
        <small>{MODES.find((m) => m.id === form.mode)!.help}</small>
      </div>
      {form.mode === 'weight' && (
        <label className="toggle">
          <input type="checkbox" checked={form.counterweight} onChange={(x) => setForm({ ...form, counterweight: x.target.checked })} />
          <span>Kilogramy odciążają<small> · maszyna z przeciwwagą, np. podciąganie: mniej kg = mniej pomocy</small></span>
        </label>
      )}
      <label className="lbl"><span>Domyślny wariant<small> · gdy nie ma jeszcze historii, np. „Smith”</small></span>
        <input className="field" list="ex-variants" value={form.defaultVariant} onChange={(x) => setForm({ ...form, defaultVariant: x.target.value })} />
        <datalist id="ex-variants">{[...(e ? variants?.get(e.id) ?? [] : [])].map((v) => <option key={v} value={v} />)}</datalist>
      </label>
      <label className="lbl"><span>Notatka<small> · technika, ustawienie sprzętu — widać ją na sali</small></span>
        <textarea className="field" value={form.note} onChange={(x) => setForm({ ...form, note: x.target.value })} />
      </label>
      {err && <div className="warnbox" role="alert">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        <button className="btn primary" onClick={save}>Zapisz</button>
        <button className="btn ghost" onClick={() => setEditing(null)}>Anuluj</button>
        {e && (e.archivedAt
          ? <button className="btn ghost" onClick={() => archive(e, false)}>Przywróć</button>
          : <button className="btn ghost danger" onClick={() => archive(e, true)}>Do archiwum</button>)}
      </div>
      {e && (usage?.get(e.id)?.entries ?? 0) > 0 && <a href={`#/historia/c/${encodeURIComponent(e.id)}`}>Cała historia ćwiczenia ›</a>}
      {e && <small className="sub">Zmiana nazwy nie zmienia zapisanych treningów — w historii zostaje nazwa z dnia treningu.</small>}
    </div>
  )

  const row = (e: Exercise) => {
    const u = usage?.get(e.id)
    const bits = [modeLabel(e.mode), e.counterweight ? 'kg = odciążenie' : null, e.defaultVariant, u?.plans.length ? `w planie: ${u.plans.join(', ')}` : null, u?.entries ? `${u.entries}× w historii` : null]
    return editing === e.id ? <div key={e.id}>{editor(e)}</div> : (
      <button key={e.id} className="exrow" onClick={() => edit(e)}>
        <span className="n">{e.name}</span>
        <small>{bits.filter(Boolean).join(' · ')}</small>
      </button>
    )
  }

  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <h1 style={{ margin: 0 }}>Plan</h1>
      <PlanTabs on="cwiczenia" />
      <p className="sub" style={{ margin: 0 }}>
        Twoja biblioteka ćwiczeń. Ustawienia są takie same na telefonie i komputerze. Nic nie znika — nieużywane ćwiczenie odkładasz do archiwum.
      </p>
      <div className="row" style={{ gap: 8 }}>
        <input className="field" type="search" placeholder="Szukaj ćwiczenia" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Szukaj ćwiczenia" />
        <button className="btn primary" onClick={() => edit()}>+ Nowe</button>
      </div>
      {editing === 'new' && editor()}

      <div className="panel exlist">
        {active.map(row)}
        {!active.length && <p className="sub" style={{ margin: 0 }}>{query ? 'Nic nie pasuje. Dodaj je przyciskiem „+ Nowe”.' : 'Biblioteka jest pusta. Dodaj ćwiczenie albo wpisz je w planie.'}</p>}
      </div>

      {archived.length > 0 && (
        <details className="panel">
          <summary>Archiwum ({archived.length})</summary>
          <div className="exlist">{archived.map(row)}</div>
        </details>
      )}
    </div>
  )
}
