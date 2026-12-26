import { useRef, useState } from 'react'
import * as data from '../data'
import { fmtSet, watermark } from '../logic'
import { SETUP_STEPS, cleanReps, daysError, daysFor, importSummary, modeShort, newDraft, type DraftItem, type SetupDraft } from '../setup'
import { go, useSetting, useToast } from '../ui'
import { ExerciseAdder, ModeChips } from './SetupParts'
import type { ExerciseMode } from '../db'

/** Szkic kreatora trzymany na urządzeniu — wyjście w połowie nic nie gubi (Start: „Dokończ konfigurację”). */
export const DRAFT_KEY = 'setup.draft'
export const DISMISS_KEY = 'setup.dismissed'

/** Pasek „Krok n z 6” (makiety W1–W4). */
export function StepHead({ step, title, onExit }: { step: number; title: string; onExit?: () => void }) {
  return (
    <div className="stephead">
      <div className="row">
        <span className="sub">Krok {step} z {SETUP_STEPS} · {title}</span>
        {onExit && <button className="linkbtn" onClick={onExit}>Wyjdź</button>}
      </div>
      <div className="stepbar" role="progressbar" aria-valuemin={1} aria-valuemax={SETUP_STEPS} aria-valuenow={step}>
        {Array.from({ length: SETUP_STEPS }, (_, i) => <i key={i} className={i < step ? 'on' : ''} />)}
      </div>
    </div>
  )
}

const url = (step: number, day = 0) => `/konfiguracja/${step}${step === 4 || step === 5 ? `/${day}` : ''}`

/**
 * Stepper „Start” (docs/ux-konfiguracja §10.1): krok 2 skąd plan, 3 treningi, 4 ćwiczenia (na każdy trening),
 * 5 serie i ciężar startowy (na każdy trening), 6 = ekran „Plan gotowy”. Krok 1 (konto) jest na ekranie logowania.
 * Tylko do tworzenia — późniejsze zmiany w edytorze planu.
 */
export default function Setup({ step: rawStep = 2, day: rawDay = 0, inline }: { step?: number; day?: number; inline?: boolean }) {
  const [stored, setStored] = useSetting<SetupDraft | null>(DRAFT_KEY, null)
  const [, setDismissed] = useSetting(DISMISS_KEY, false)
  const [custom, setCustom] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const toast = useToast()
  const draft = stored ?? newDraft()
  const step = Math.min(Math.max(rawStep, 2), 5)
  const day = Math.min(Math.max(rawDay, 0), Math.max(draft.days.length - 1, 0))

  const save = (patch: Partial<SetupDraft>) => setStored({ ...draft, ...patch })
  const to = (s: number, d = 0) => { setErr(null); save({ step: s, dayIdx: d }); go(url(s, d)) }
  const exit = () => go('/')
  /** „Wróć” zawsze o jeden krok (także przy wejściu przez „Dokończ konfigurację”, gdy historia przeglądarki jest pusta). */
  const back = () => {
    const n = draft.days.length - 1
    if (step === 3) return to(2)
    if (step === 4) return day > 0 ? to(4, day - 1) : to(3)
    return day > 0 ? to(5, day - 1) : to(4, n)
  }
  const dayName = draft.days[day]?.name ?? 'A'
  const setItems = (items: DraftItem[]) => save({ days: draft.days.map((d, i) => (i === day ? { ...d, items } : d)) })
  const items = draft.days[day]?.items ?? []
  const allItems = draft.days.flatMap((d) => d.items)

  if (step === 2) {
    /** „Przenoszę swoje dane”: kopia wczytuje się tutaj, bez wycieczki do Ustawień; po wczytaniu Start z planem z kopii. */
    const importFile = async (f: File) => {
      setErr(null)
      setBusy(true)
      try {
        const c = await data.importAll(JSON.parse(await f.text()))
        setStored(null)
        setDismissed(true)
        go('/')
        toast({ text: c.plans ? importSummary(c) : `${importSummary(c)}. W kopii nie było planu: ułożysz go w zakładce Plan.` })
      } catch (e) {
        setErr(e instanceof SyntaxError ? 'To nie jest plik kopii (JSON). Wybierz plik z Ustawienia → Eksport JSON.' : (e as Error).message)
      } finally {
        setBusy(false)
      }
    }
    return (
      <div className="stack setup" style={{ maxWidth: 520 }}>
        <StepHead step={2} title="Twój plan" onExit={inline ? undefined : exit} />
        <h1 style={{ margin: 0 }}>Skąd weźmiesz plan?</h1>
        <p className="sub" style={{ margin: 0 }}>Plan to treningi robione po kolei (A, B…) i ćwiczenia w nich. Na sali nie wpisujesz nazw.</p>
        <button className="big primary" onClick={() => to(3)}>
          <div className="k">Ułożę od zera</div>
          <div className="d">Wpiszesz treningi i ćwiczenia. Około 3 minut.</div>
        </button>
        <button className="big" onClick={() => file.current?.click()} disabled={busy}>
          <div className="k">Przenoszę swoje dane</div>
          <div className="d">{busy ? 'Wczytuję…' : 'Wybierz plik kopii z tej aplikacji (Ustawienia → Eksport JSON). Scala, niczego nie kasuje.'}</div>
        </button>
        <input ref={file} type="file" accept="application/json,.json" hidden aria-label="Plik kopii danych"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = '' }} />
        {err && <div className="warnbox" role="alert">{err}</div>}
        <div className="row" style={{ justifyContent: 'flex-start' }}>
          <button className="btn ghost" onClick={() => { setDismissed(true); if (!inline) go('/') }}>Pomiń</button>
        </div>
      </div>
    )
  }

  if (step === 3) {
    const kind = custom ? 'own' : draft.days.map((d) => d.name).join('/') === 'A/B' ? 'AB' : draft.days.map((d) => d.name).join('/') === 'A/B/C' ? 'ABC' : 'own'
    const next = () => {
      const e = daysError(draft.days)
      if (e) return setErr(e)
      save({ name: draft.name.trim() || 'Mój plan', days: draft.days.map((d) => ({ ...d, name: d.name.trim() })) })
      to(4, 0)
    }
    return (
      <div className="stack setup" style={{ maxWidth: 520 }}>
        <StepHead step={3} title="Treningi" onExit={exit} />
        <h1 style={{ margin: 0 }}>Jakie masz treningi?</h1>
        <label className="lbl">Nazwa planu
          <input className="field" value={draft.name} onChange={(e) => save({ name: e.target.value })} placeholder="np. FBW 3×" />
        </label>
        <div className="seg modes" role="radiogroup" aria-label="Treningi">
          <button role="radio" aria-checked={kind === 'AB'} className={kind === 'AB' ? 'on' : ''} onClick={() => { setCustom(false); save({ days: daysFor('AB', draft.days) }) }}>A / B</button>
          <button role="radio" aria-checked={kind === 'ABC'} className={kind === 'ABC' ? 'on' : ''} onClick={() => { setCustom(false); save({ days: daysFor('ABC', draft.days) }) }}>A / B / C</button>
          <button role="radio" aria-checked={kind === 'own'} className={kind === 'own' ? 'on' : ''} onClick={() => setCustom(true)}>własne nazwy</button>
        </div>
        {kind === 'own' && (
          <div className="stack" style={{ gap: 6 }}>
            {draft.days.map((d, i) => (
              <div key={i} className="row" style={{ gap: 6 }}>
                <input className="field" value={d.name} placeholder="np. Push, Nogi" aria-label={`Trening ${i + 1}`}
                  onChange={(e) => save({ days: draft.days.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                <button className="iconbtn" aria-label={`Usuń trening ${d.name || i + 1}`} disabled={draft.days.length < 2}
                  onClick={() => save({ days: draft.days.filter((_, j) => j !== i) })}>×</button>
              </div>
            ))}
            <button className="btn small ghost" style={{ alignSelf: 'flex-start' }} onClick={() => save({ days: [...draft.days, { name: '', items: [] }] })}>+ trening</button>
          </div>
        )}
        <p className="sub" style={{ margin: 0 }}>Robisz je po kolei. Po {draft.days[0]?.name || 'A'} aplikacja podpowie {draft.days[1]?.name || 'następny'}, po ostatnim znowu {draft.days[0]?.name || 'A'}.</p>
        {err && <div className="warnbox" role="alert">{err}</div>}
        <div className="row">
          <button className="btn ghost" onClick={back}>‹ Wróć</button>
          <button className="btn primary" onClick={next}>Dalej</button>
        </div>
      </div>
    )
  }

  if (step === 4) {
    const last = day === draft.days.length - 1
    const add = (name: string, mode: ExerciseMode) => {
      if (items.some((i) => i.name.toLowerCase() === name.toLowerCase())) return
      const same = allItems.find((i) => i.name.toLowerCase() === name.toLowerCase())
      setItems([...items, { name, mode: same?.mode ?? mode, sets: '', reps: '', load: '' }])
    }
    const setMode = (idx: number, mode: ExerciseMode) => {
      const nm = items[idx].name.toLowerCase()
      // ten sam sposób zapisu w każdym treningu: to jedno ćwiczenie w bibliotece
      save({ days: draft.days.map((d) => ({ ...d, items: d.items.map((i) => (i.name.toLowerCase() === nm ? { ...i, mode } : i)) })) })
    }
    return (
      <div className="stack setup" style={{ maxWidth: 520 }}>
        <StepHead step={4} title={`Ćwiczenia w ${dayName}`} onExit={exit} />
        <h1 style={{ margin: 0 }}>Ćwiczenia w {dayName}</h1>
        {items.length === 0 && <p className="sub" style={{ margin: 0 }}>Wpisz pierwsze ćwiczenie albo wybierz z podpowiedzi. Kolejność ustawisz później w edytorze planu.</p>}
        {items.map((it, i) => (
          <SetupItem key={it.name} item={it} onMode={(m) => setMode(i, m)} onRemove={() => setItems(items.filter((_, j) => j !== i))} />
        ))}
        <ExerciseAdder onAdd={(n, m) => add(n, m)} extra={allItems.map((i) => ({ name: i.name, mode: i.mode }))} placeholder="+ ćwiczenie, np. Przysiad" />
        <div className="row">
          <button className="btn ghost" onClick={back}>‹ Wróć</button>
          <button className="btn primary" onClick={() => (last ? to(5, 0) : to(4, day + 1))} disabled={!items.length && !allItems.length}>
            {last ? 'Dalej: serie i ciężar' : `Dalej: ćwiczenia w ${draft.days[day + 1].name}`}
          </button>
        </div>
        {!items.length && <small className="sub">Trening bez ćwiczeń zostanie w planie pusty — uzupełnisz go w edytorze.</small>}
      </div>
    )
  }

  // krok 5: serie, powtórzenia i ciężar startowy
  const last = day === draft.days.length - 1
  const upd = (idx: number, patch: Partial<DraftItem>) => setItems(items.map((it, j) => (j === idx ? { ...it, ...patch } : it)))
  const sample = items.find((i) => i.reps.trim()) ?? items[0]
  const preview = sample ? Array.from({ length: Math.min(Number(sample.sets) || 3, 5) }, (_, i) =>
    watermark(sample.mode, { sets: Number(sample.sets) || null, reps: cleanReps(sample.reps), load: sample.mode === 'bodyweight' ? null : sample.load || null }, null, i)) : []
  const finish = async () => {
    setBusy(true)
    try {
      const plan = await data.finishSetup(draft)
      setStored(null)
      go(`/plan/${plan.lineageId}/gotowe/start`)
    } catch (x) {
      setErr((x as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="stack setup" style={{ maxWidth: 560 }}>
      <StepHead step={5} title={`Serie i ciężar w ${dayName}`} onExit={exit} />
      <h1 style={{ margin: 0 }}>Serie i ciężar w {dayName}</h1>
      <p className="sub" style={{ margin: 0 }}>Wszystko opcjonalne. Ciężar startowy to ostatni, jaki pamiętasz. Na sali podpowie pierwszą serię.</p>
      {items.length === 0 ? <p className="sub">W tym treningu nie ma ćwiczeń.</p> : (
        <div className="setgrid">
          <span className="sub">ćwiczenie</span><span className="sub">serie</span><span className="sub">powt.</span><span className="sub">kg / guma</span>
          {items.map((it, i) => (
            <div key={it.name} style={{ display: 'contents' }}>
              <span className="exn">{it.name}<small className="sub"> · {modeShort(it.mode)}</small></span>
              <input className="field" inputMode="numeric" placeholder="np. 3" aria-label={`${it.name}: serie`} value={it.sets} onChange={(e) => upd(i, { sets: e.target.value.replace(/\D/g, '') })} />
              <input className="field" placeholder="np. 8–10" aria-label={`${it.name}: powtórzenia`} value={it.reps} onChange={(e) => upd(i, { reps: e.target.value })} />
              {it.mode === 'bodyweight' ? <span className="sub" style={{ alignSelf: 'center' }}>—</span>
                : <input className="field" inputMode={it.mode === 'assist' ? 'text' : 'decimal'} placeholder={it.mode === 'assist' ? 'np. czerwona' : 'np. 60'}
                  aria-label={`${it.name}: ${it.mode === 'assist' ? 'guma' : 'ciężar startowy, kg'}`} value={it.load} onChange={(e) => upd(i, { load: e.target.value })} />}
            </div>
          ))}
        </div>
      )}
      {sample && (
        <div className="stack" style={{ gap: 6 }}>
          <span className="sub">Tak zobaczysz {sample.name} na sali. Stuknięcie kratki zapisze serię:</span>
          <div className="slots" aria-hidden>
            {preview.map((wm, i) => (
              <span key={i} className="slot">{!wm ? `seria ${i + 1}` : sample.mode === 'weight' && wm.kg == null ? `${wm.reps}×? kg` : fmtSet(wm)}</span>
            ))}
          </div>
          {sample.mode === 'weight' && !sample.load.trim() && <small className="sub">Bez ciężaru kratka „? kg” otworzy wpis — kilogramy wpiszesz przy pierwszej serii.</small>}
        </div>
      )}
      <small className="sub">RIR, skok i alternatywy ustawisz później w edytorze planu.</small>
      {err && <div className="warnbox" role="alert">{err}</div>}
      <div className="row">
        <button className="btn ghost" onClick={back}>‹ Wróć</button>
        {last ? <button className="btn primary" onClick={finish} disabled={busy}>{busy ? 'Zapisuję…' : 'Zapisz plan'}</button>
          : <button className="btn primary" onClick={() => to(5, day + 1)}>Dalej: {draft.days[day + 1].name}</button>}
      </div>
    </div>
  )
}

function SetupItem({ item, onMode, onRemove }: { item: DraftItem; onMode: (m: ExerciseMode) => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="card stack" style={{ gap: 6 }}>
      <div className="row">
        <span className="exn">{item.name}</span>
        <span className="row" style={{ gap: 4 }}>
          <button className="chip" aria-expanded={open} onClick={() => setOpen(!open)}>{modeShort(item.mode)}</button>
          <button className="iconbtn" aria-label={`Usuń ${item.name}`} onClick={onRemove}>×</button>
        </span>
      </div>
      {open && <ModeChips value={item.mode} onChange={(m) => { onMode(m); setOpen(false) }} />}
    </div>
  )
}
