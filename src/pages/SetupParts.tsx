import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import type { Exercise, ExerciseMode } from '../db'
import { MODE_OPTIONS, similarExercise, starterMatches } from '../setup'
import { BottomSheet, useToast } from '../ui'

/** Wybór sposobu zapisu z opisem pod spodem (B9). */
export function ModeChips({ value, onChange, label = 'Jak zapisujesz to ćwiczenie?' }: { value: ExerciseMode; onChange: (m: ExerciseMode) => void; label?: string }) {
  return (
    <div className="lbl">
      <span>{label}</span>
      <div className="seg modes" role="radiogroup" aria-label={label}>
        {MODE_OPTIONS.map((m) => (
          <button key={m.id} type="button" role="radio" aria-checked={value === m.id} className={value === m.id ? 'on' : ''} onClick={() => onChange(m.id)}>{m.label}</button>
        ))}
      </div>
      <small>{MODE_OPTIONS.find((m) => m.id === value)!.help}</small>
    </div>
  )
}

/** B13/W4: zmiana sposobu zapisu w dolnym arkuszu — z sali albo z ekranu „Plan gotowy”. */
export function ModeSheet({ exercise, onClose, inSession }: { exercise: Exercise; onClose: () => void; inSession?: boolean }) {
  const [mode, setMode] = useState<ExerciseMode>(exercise.mode ?? 'weight')
  const toast = useToast()
  const save = async () => {
    await data.setExerciseMode(exercise.id, mode)
    onClose()
    toast({ text: `${exercise.name}: ${MODE_OPTIONS.find((m) => m.id === mode)!.label}` })
  }
  return (
    <BottomSheet title={exercise.name} aside="sposób zapisu" onClose={onClose}>
      <ModeChips value={mode} onChange={setMode} />
      <small className="sub">{inSession ? 'Od następnej serii. Już wpisane zostaną bez zmian.' : 'Zapisane serie zostaną bez zmian.'} Kolejność gum i inne ustawienia: <a href={`#/plan/cwiczenia/${encodeURIComponent(exercise.id)}`}>ustawienia ćwiczenia</a>.</small>
      <button className="btn primary block" onClick={save} disabled={mode === (exercise.mode ?? 'weight')}>Zapisz</button>
    </BottomSheet>
  )
}

/**
 * Pole „+ ćwiczenie” (B7, B9): podpowiedzi z biblioteki i z listy startowej (D3), zatrzymanie przy podobnej nazwie
 * i wybór sposobu zapisu dla nazwy spoza biblioteki (domyślnie kg × powt. — zero dodatkowych stuknięć).
 * `extra` to nazwy spoza bazy, które też się liczą (np. wpisane już w kreatorze).
 */
export function ExerciseAdder({ onAdd, extra = [], placeholder = '+ ćwiczenie', label, compact }: {
  onAdd: (name: string, mode: ExerciseMode, existing: Exercise | null) => void | Promise<void>
  extra?: { name: string; mode: ExerciseMode }[]
  placeholder?: string
  label?: string
  compact?: boolean
}) {
  const lib = useLiveQuery(() => data.exerciseList(), [], [] as Exercise[])
  const [name, setName] = useState('')
  const [mode, setMode] = useState<ExerciseMode | null>(null)
  const [asNew, setAsNew] = useState(false)
  const listId = `ex-add-${placeholder.length}-${extra.length}`

  const pool: Exercise[] = [...lib.filter((e) => !e.archivedAt)]
  for (const x of extra) {
    if (!pool.some((e) => e.name.toLowerCase() === x.name.toLowerCase())) pool.push({ id: `draft:${x.name}`, name: x.name, mode: x.mode, createdAt: '', updatedAt: '' })
  }
  const clean = name.trim().replace(/\s+/g, ' ')
  const exact = clean ? pool.find((e) => e.name.toLowerCase() === clean.toLowerCase() || (e.aliases ?? []).some((a) => a.toLowerCase() === clean.toLowerCase())) ?? null : null
  const similar = clean && !exact && !asNew ? similarExercise(clean, pool) : null
  const starters = clean && !exact ? starterMatches(clean, pool.map((e) => e.name)) : []
  const isNew = !!clean && !exact && !similar

  const reset = () => { setName(''); setMode(null); setAsNew(false) }
  const add = async (n = clean, m?: ExerciseMode) => {
    if (!n) return
    const found = pool.find((e) => e.name.toLowerCase() === n.toLowerCase()) ?? null
    const real = found && !found.id.startsWith('draft:') ? found : null
    await onAdd(found?.name ?? n, m ?? found?.mode ?? mode ?? 'weight', real)
    reset()
  }

  return (
    <div className="adder stack" style={{ gap: 8 }}>
      {label && <span className="lbl">{label}</span>}
      <div className="row" style={{ gap: 8 }}>
        <input className="field" list={listId} placeholder={placeholder} value={name} aria-label={label ?? 'Nazwa ćwiczenia'}
          onChange={(e) => { setName(e.target.value); setAsNew(false) }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !similar) add() }} />
        <button className="btn" onClick={() => add()} disabled={!clean || !!similar}>Dodaj</button>
      </div>
      <datalist id={listId}>{pool.map((e) => <option key={e.id} value={e.name} />)}</datalist>
      {similar && (
        <div className="callout" role="alert">
          Masz już „{similar.name}”. Użyć go?
          <div className="row" style={{ justifyContent: 'flex-start', gap: 8, marginTop: 6 }}>
            <button className="btn small primary" onClick={() => add(similar.name)}>Użyj</button>
            <button className="btn small ghost" onClick={() => setAsNew(true)}>Dodaj jako nowe</button>
          </div>
        </div>
      )}
      {starters.length > 0 && !similar && (
        <div className="chips" aria-label="Podpowiedzi nazw">
          {starters.map((s) => <button key={s.name} type="button" className="chip" onClick={() => add(s.name, s.mode)}>+ {s.name}</button>)}
        </div>
      )}
      {isNew && !compact && <ModeChips value={mode ?? 'weight'} onChange={setMode} />}
      {isNew && compact && (
        <div className="seg modes" role="radiogroup" aria-label="Jak zapisujesz to ćwiczenie?">
          {MODE_OPTIONS.map((m) => <button key={m.id} type="button" role="radio" aria-checked={(mode ?? 'weight') === m.id} className={(mode ?? 'weight') === m.id ? 'on' : ''} onClick={() => setMode(m.id)}>{m.label}</button>)}
        </div>
      )}
    </div>
  )
}
