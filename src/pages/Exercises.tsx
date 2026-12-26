import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { db, type Exercise, type ExerciseMode } from '../db'
import { levelKey } from '../logic'
import { go, useToast } from '../ui'
import { MODE_OPTIONS } from '../setup'
import { PlanTabs } from './Plans'

/** Jedna lista sposobów zapisu w całej aplikacji (B9, B13, B18). */
export const MODES: { id: ExerciseMode; label: string; help: string }[] = MODE_OPTIONS
const modeLabel = (m?: ExerciseMode) => MODES.find((x) => x.id === (m ?? 'weight'))!.label

interface Form { name: string; mode: ExerciseMode; counterweight: boolean; levels: string; defaultVariant: string; note: string }
const toForm = (e?: Exercise): Form => ({ name: e?.name ?? '', mode: e?.mode ?? 'weight', counterweight: !!e?.counterweight, levels: (e?.levels ?? []).join('\n'), defaultVariant: e?.defaultVariant ?? '', note: e?.note ?? '' })
const levelLines = (t: string) => t.split('\n').map((x) => x.trim()).filter(Boolean)

const LIST = '/plan/cwiczenia'

/** Biblioteka ćwiczeń; z `id` — ustawienia jednego ćwiczenia jako osobny ekran (B18). `nowe` = nowe ćwiczenie. */
export default function Exercises({ id }: { id?: string }) {
  const list = useLiveQuery(() => data.exerciseList(), [])
  const usage = useLiveQuery(() => data.exerciseUsage(), [])
  const variants = useLiveQuery(async () => {
    const m = new Map<string, Set<string>>()
    for (const e of await db.entries.toArray()) if (e.variant) m.set(e.exerciseId, (m.get(e.exerciseId) ?? new Set()).add(e.variant))
    return m
  }, [])
  /** Opisy gum użyte w historii ćwiczenia — do ułożenia kolejności jednym kliknięciem. */
  const assists = useLiveQuery(async () => {
    const m = new Map<string, Set<string>>()
    for (const e of await db.entries.toArray()) {
      if (e.deletedAt) continue
      for (const s of e.sets) if (s.assist?.trim()) m.set(e.exerciseId, (m.get(e.exerciseId) ?? new Set()).add(s.assist.trim()))
    }
    return m
  }, [])
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<string | null>(null)        // id | 'new'
  const [form, setForm] = useState<Form>(toForm())
  const [err, setErr] = useState<string | null>(null)
  const [split, setSplit] = useState<{ variants: string[]; to: string } | null>(null)
  const toast = useToast()
  const isNewRoute = !!id && id.startsWith('nowe')
  // ekran ustawień: formularz z ćwiczenia, gdy biblioteka się wczyta
  useEffect(() => {
    if (!id || !list || editing !== null) return
    if (isNewRoute) { setEditing('new'); setForm(toForm({ name: new URLSearchParams(id.split('?')[1] ?? '').get('nazwa') ?? '' } as Exercise)); return }
    const e = list.find((x) => x.id === id)
    if (e) { setEditing(e.id); setForm(toForm(e)) }
  }, [id, list, editing, isNewRoute])
  if (!list) return null

  const query = q.trim().toLowerCase()
  const match = (e: Exercise) => !query || e.name.toLowerCase().includes(query) || (e.aliases ?? []).some((a) => a.toLowerCase().includes(query))
  const active = list.filter((e) => !e.archivedAt && match(e))
  const archived = list.filter((e) => e.archivedAt && match(e))

  const edit = (e?: Exercise) => go(e ? `${LIST}/${encodeURIComponent(e.id)}` : `${LIST}/nowe${q.trim() ? `?nazwa=${encodeURIComponent(q.trim())}` : ''}`)
  const save = async () => {
    setErr(null)
    try {
      const ex = await data.saveExercise(editing === 'new' ? null : editing, {
        name: form.name, mode: form.mode, counterweight: form.counterweight, levels: levelLines(form.levels), defaultVariant: form.defaultVariant, note: form.note,
      })
      go(LIST)
      toast({ text: `Zapisano: ${ex.name}` })
    } catch (x) {
      setErr((x as Error).message)
    }
  }
  const archive = async (e: Exercise, on: boolean) => {
    await data.setExerciseArchived(e.id, on)
    go(LIST)
    toast({ text: on ? `„${e.name}” w archiwum — historia zostaje` : `Przywrócono „${e.name}”` })
  }

  /** Buglog #4: przeniesienie zapisów z wybranymi wariantami do innego ćwiczenia. */
  const doSplit = async (e: Exercise) => {
    if (!split) return
    setErr(null)
    try {
      const r = await data.moveVariantToExercise(e.id, split.variants, split.to)
      setSplit(null)
      go(LIST)
      toast({ text: `Przeniesiono ${r.moved} ${r.moved === 1 ? 'zapis' : 'zapisów'} do „${r.to.name}”. Sposób zapisu ustawisz w jego ustawieniach.` })
    } catch (x) {
      setErr((x as Error).message)
    }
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
          <span>Kilogramy odciążają<small> · włącz, gdy kg pomagają, np. maszyna do podciągania z przeciwwagą. Wtedy mniej kg oznacza postęp.</small></span>
        </label>
      )}
      {form.mode === 'assist' && (() => {
        const have = levelLines(form.levels).map((l) => levelKey(l))
        const unused = [...(e ? assists?.get(e.id) ?? [] : [])].filter((a) => levelKey(a) && !have.includes(levelKey(a)))
        return (
          <label className="lbl"><span>Kolejność gum<small> · od najłatwiejszej do najtrudniejszej, po jednej w wierszu, np. czarna (najwięcej pomocy), potem fioletowa, czerwona. Wykres pokaże najtrudniejszą gumę z sesji. Opcjonalne.</small></span>
            <textarea className="field" rows={Math.max(3, levelLines(form.levels).length + 1)} placeholder={'np.\nczarna\nfioletowa\nczerwona'}
              value={form.levels} onChange={(x) => setForm({ ...form, levels: x.target.value })} />
            {unused.length > 0 && (
              <small>Użyte w historii, spoza listy:{' '}
                {unused.map((a) => (
                  <button key={a} type="button" className="linkbtn" onClick={() => setForm({ ...form, levels: [...levelLines(form.levels), a].join('\n') })}>+ {a}</button>
                ))}
              </small>
            )}
          </label>
        )
      })()}
      <label className="lbl"><span>Domyślny wariant<small> · gdy nie ma jeszcze historii, np. „na suwnicy Smitha” albo „z pasem”</small></span>
        <input className="field" list="ex-variants" value={form.defaultVariant} onChange={(x) => setForm({ ...form, defaultVariant: x.target.value })} />
        <datalist id="ex-variants">{[...(e ? variants?.get(e.id) ?? [] : [])].map((v) => <option key={v} value={v} />)}</datalist>
      </label>
      <label className="lbl"><span>Notatka<small> · technika, ustawienie sprzętu — widać ją na sali</small></span>
        <textarea className="field" value={form.note} onChange={(x) => setForm({ ...form, note: x.target.value })} />
      </label>
      {err && <div className="warnbox" role="alert">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        <button className="btn primary" onClick={save}>Zapisz</button>
        <a className="btn ghost" href={`#${LIST}`}>Anuluj</a>
        {e && (e.archivedAt
          ? <button className="btn ghost" onClick={() => archive(e, false)}>Przywróć</button>
          : <button className="btn ghost danger" onClick={() => archive(e, true)}>Do archiwum</button>)}
      </div>
      {e && (variants?.get(e.id)?.size ?? 0) > 0 && (
        <details className="morebox" open={!!split}>
          <summary>Przenieś wariant do innego ćwiczenia</summary>
          <div className="stack" style={{ marginTop: 10 }}>
            <small className="sub">Gdy pod jedną nazwą zapisywane były dwa różne ćwiczenia (np. ściąganie drążka i podciąganie z gumą).
              Zapisy z zaznaczonymi wariantami przejdą do wskazanego ćwiczenia razem z wariantem. Zmiana trafia do historii zmian.</small>
            <div className="chips">
              {[...(variants?.get(e.id) ?? [])].sort().map((v) => {
                const on = !!split?.variants.includes(v)
                return <button key={v} type="button" className={`chip ${on ? 'on' : ''}`}
                  onClick={() => { const cur = split ?? { variants: [], to: '' }; setSplit({ ...cur, variants: on ? cur.variants.filter((x) => x !== v) : [...cur.variants, v] }) }}>{v}</button>
              })}
            </div>
            <div className="row" style={{ gap: 8 }}>
              <input className="field" list="ex-all" placeholder="do ćwiczenia, np. Podciąganie z gumą" value={split?.to ?? ''}
                onChange={(x) => setSplit({ variants: split?.variants ?? [], to: x.target.value })} />
              <button className="btn" disabled={!split?.variants.length || !split.to.trim()} onClick={() => doSplit(e)}>Przenieś</button>
              <datalist id="ex-all">{list.filter((x) => x.id !== e.id).map((x) => <option key={x.id} value={x.name} />)}</datalist>
            </div>
          </div>
        </details>
      )}
      {e && (usage?.get(e.id)?.entries ?? 0) > 0 && <a href={`#/historia/c/${encodeURIComponent(e.id)}`}>Cała historia ćwiczenia ›</a>}
      {e && <small className="sub">Zmiana nazwy nie zmienia zapisanych treningów — w historii zostaje nazwa z dnia treningu.</small>}
    </div>
  )

  const row = (e: Exercise) => {
    const u = usage?.get(e.id)
    const bits = [modeLabel(e.mode), e.counterweight ? 'kg = odciążenie' : null, e.mode === 'assist' && e.levels?.length ? `gumy: ${e.levels.join(' → ')}` : null, e.defaultVariant, u?.plans.length ? `w planie: ${u.plans.join(', ')}` : null, u?.entries ? `${u.entries}× w historii` : null]
    return (
      <button key={e.id} className="exrow" onClick={() => edit(e)}>
        <span className="n">{e.name}</span>
        <small>{bits.filter(Boolean).join(' · ')}</small>
      </button>
    )
  }

  if (id) {
    const e = isNewRoute ? undefined : list.find((x) => x.id === id)
    if (!isNewRoute && !e) return <div className="panel empty">Nie ma takiego ćwiczenia. <a href={`#${LIST}`}>Wróć do biblioteki</a></div>
    if (editing === null) return null
    return (
      <div className="stack" style={{ maxWidth: 640 }}>
        <a className="back" href={`#${LIST}`}>‹ Ćwiczenia</a>
        {editor(e)}
      </div>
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
