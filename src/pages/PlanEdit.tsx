import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import type { PlanDay, PlanItem } from '../db'
import { fmtDate, fmtNum, heaviest, ladderOf, loadKg, lowerBound, parseNum, parseRung, repsRange } from '../logic'
import { parseReps } from '../contract'
import { go, useToast } from '../ui'

/** Niezapisane zmiany przeżywają przejście do innej zakładki (np. do biblioteki ćwiczeń). */
const drafts = new Map<string, { name: string; days: PlanDay[]; description: string }>()

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
/** Buglog #6: reguła progresji pozycji planu jednym zdaniem — to samo liczy znak wodny na sali (logic.progressionTarget). */
function ruleLine(it: PlanItem): string {
  const l = ladderOf(it)
  if (!l.length) return 'Podaj serie i przedział powtórzeń (np. 3 × 6–12) — wtedy na sali podpowiedź pokaże cel na dziś. Bez tego: jak ostatnio.'
  const r = (x: { sets: number; reps: number }) => `${x.sets}×${x.reps}`
  const steps = l.length > 6 ? `${r(l[0])} → ${r(l[1])} → … → ${r(l[l.length - 1])}` : l.map(r).join(' → ')
  const up = it.stepKg != null ? `dokładasz ${fmtNum(it.stepKg)} kg i wracasz na ${r(l[0])}` : it.stepText ? `${it.stepText} i wracasz na ${r(l[0])}` : 'zostajesz na górze (wpisz skok, żeby dokładać)'
  return `Szczeble: ${steps}. Szczebel zaliczony = tyle serii na ciężarze roboczym, każda z co najmniej tyloma powtórzeniami. Po zaliczeniu ${r(l[l.length - 1])} ${up}.`
}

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
  const [description, setDescription] = useState('')
  const [altAdd, setAltAdd] = useState('')
  const [reason, setReason] = useState('')
  const [adding, setAdding] = useState<Record<string, string>>({})
  const [open, setOpen] = useState<string | null>(null)
  const [confirmDel, setConfirmDel] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const toast = useToast()

  useEffect(() => {
    if (plan === undefined || days !== null) return
    const d = drafts.get(id)
    if (d) { setName(d.name); setDays(d.days); setDescription(d.description); return }
    setName(plan?.name ?? '')
    setDescription(plan?.description ?? '')
    setDays(plan ? structuredClone(plan.days) : [data.newDay('A'), data.newDay('B')])
  }, [plan, days, id])

  useEffect(() => {
    if (days === null) return
    const clean = JSON.stringify(days) === JSON.stringify(plan?.days ?? null) && name === (plan?.name ?? '') && description === (plan?.description ?? '')
    if (clean) drafts.delete(id)
    else drafts.set(id, { name, days, description })
  }, [name, days, description, plan, id])

  /** „Ciężar teraz” (F3.6) dla ćwiczeń planu: najcięższa seria z ostatniej sesji. */
  const ids = (days ?? []).flatMap((d) => d.items.map((i) => i.exerciseId)).join('|')
  const lastKg = useLiveQuery(async () => {
    const out = new Map<string, number>()
    for (const exId of new Set(ids.split('|').filter(Boolean))) {
      const prev = await data.previousEntry(exId, Number.MAX_SAFE_INTEGER)
      const kg = prev ? heaviest(prev.sets) : null
      if (kg != null) out.set(exId, kg)
    }
    return out
  }, [ids], new Map<string, number>())

  if (days === null || plan === undefined) return null
  if (!isNew && !plan) return <div className="panel empty">Nie ma takiego planu. <a href="#/plan">Wróć do planów</a></div>

  const dirty = isNew || JSON.stringify(days) !== JSON.stringify(plan?.days) || name !== plan?.name || description !== (plan?.description ?? '')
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
  const addAlt = async (di: number, ii: number) => {
    const n = altAdd.trim()
    if (!n) return
    const ex = await data.ensureExercise(n)
    const it = days[di].items[ii]
    setAltAdd('')
    if (ex.id === it.exerciseId || (it.alternatives ?? []).some((a) => a.exerciseId === ex.id)) return
    updItem(di, ii, { alternatives: [...(it.alternatives ?? []), { exerciseId: ex.id, variant: null, note: null }] })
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
    const p = await data.savePlan(name, clean, reason.trim() || undefined, isNew ? null : id, description)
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
    setDescription(plan!.description ?? '')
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
      <label className="lbl" style={{ maxWidth: 720 }}><span>Opis i zasady planu<small> · np. kiedy dokładasz, kiedy wracasz do poprzedniego ciężaru</small></span>
        <textarea className="field" rows={description ? 3 : 2} value={description} onChange={(e) => setDescription(e.target.value)}
          placeholder="np. Dokładam, gdy wszystkie serie robocze dojdą do góry; po skoku zaczynam od dołu." />
      </label>
      <p className="sub" style={{ margin: 0 }}>
        Treningi robisz po kolei: po {days[0]?.name || 'A'} aplikacja podpowie {days[1]?.name || 'następny'}. Serie, przedział powtórzeń i skok są regułą progresji:
        na sali podpowiedź w kratkach pokazuje cel na dziś wyliczony z tej reguły i z ostatniej sesji.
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
              const extra = [it.load && `obc. ${it.load}`, it.rir && `RIR ${it.rir}`,
                it.stepKg != null ? `skok ${fmtNum(it.stepKg)} kg` : it.stepText && `skok: ${it.stepText}`,
                it.variant, it.note, it.alternatives?.length && `alt.: ${it.alternatives.map((a) => exName(a.exerciseId)).join(', ')}`].filter(Boolean).join(' · ')
              const ex = exercises?.get(it.exerciseId)
              const kgMode = (ex?.mode ?? 'weight') === 'weight' && !ex?.counterweight
              const top = parseReps(it.reps).max
              const nowKg = loadKg(it.load) ?? lastKg.get(it.exerciseId) ?? null
              const lb = kgMode ? lowerBound(top, nowKg, it.stepKg ?? null) : null
              const step = it.stepKg != null ? fmtNum(it.stepKg) : it.stepText ?? ''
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
                      <label className="lbl">Serie<input className="field" inputMode="numeric" placeholder="np. 3" value={it.sets ?? ''}
                        onChange={(e) => updItem(di, ii, { sets: e.target.value ? Number(e.target.value.replace(/\D/g, '')) || null : null })} /></label>
                      <label className="lbl">Przedział powtórzeń<input className="field" placeholder="np. 6–12" value={it.reps ?? ''}
                        onChange={(e) => updItem(di, ii, { reps: e.target.value || null })} /></label>
                      <label className="lbl">Obciążenie<input className="field" placeholder="np. 85 albo fiolet" value={it.load ?? ''}
                        onChange={(e) => updItem(di, ii, { load: e.target.value || null })} /></label>
                      <label className="lbl">RIR<input className="field" placeholder="np. 1–2" value={it.rir ?? ''}
                        onChange={(e) => updItem(di, ii, { rir: e.target.value || null })} /></label>
                      <label className="lbl">Skok<input key={`step-${step}`} className="field" placeholder="kg albo opis, np. 2,5 / lżejsza guma" defaultValue={step}
                        onBlur={(e) => {
                          const t = e.target.value.trim(); const n = parseNum(t)
                          updItem(di, ii, n != null && n > 0 ? { stepKg: n, stepText: null } : { stepKg: null, stepText: t || null })
                        }} /></label>
                      <div className="lbl wide">
                        {nowKg != null && <span className="sub">Ciężar teraz: {fmtNum(nowKg)} kg{loadKg(it.load) != null ? ' (z planu)' : ' (ostatnia sesja)'}</span>}
                        {lb != null && top != null && (
                          <span className="row" style={{ justifyContent: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
                            <span>Dół wg arkusza: <b>{lb}</b> <small className="sub">(góra {top}, {fmtNum(nowKg)} kg, skok {fmtNum(it.stepKg)} kg)</small></span>
                            {parseReps(it.reps).min !== lb && <button className="btn small" onClick={() => updItem(di, ii, { reps: `${lb}–${top}` })}>Wstaw {lb}–{top}</button>}
                          </span>
                        )}
                        {kgMode && it.stepKg != null && top != null && lb == null && <span className="sub">Dół liczy się dla góry 3–12 i znanego ciężaru (obciążenie w planie albo ostatnia sesja).</span>}
                      </div>
                      <label className="lbl wide"><span>Szczeble progresji<small> · opcjonalnie; bez nich co jedno powtórzenie w przedziale</small></span>
                        <input key={`ladder-${(it.ladder ?? []).join(',')}`} className="field"
                          placeholder={ladderOf({ ...it, ladder: null }).map((x) => `${x.sets}x${x.reps}`).join(', ') || 'np. 3x6, 3x8, 3x10, 3x11, 3x12'}
                          defaultValue={(it.ladder ?? []).join(', ')}
                          onBlur={(e) => {
                            const list = e.target.value.split(/[,;]+/).map((x) => x.trim()).filter(Boolean)
                            const ok = list.filter((x) => parseRung(x))
                            if (ok.length !== list.length) toast({ text: 'Szczebel zapisuj jako serie x powtórzenia, np. 3x8. Pominięto: ' + list.filter((x) => !parseRung(x)).join(', ') })
                            updItem(di, ii, { ladder: ok.length ? ok.map((x) => x.toLowerCase().replace(/\s+/g, '').replace('×', 'x')) : null })
                          }} /></label>
                      {it.reps && !repsRange(it.reps) && !(it.ladder ?? []).length && <div className="lbl wide sub warn">Przedział „{it.reps}” to tekst — podpowiedź na sali go nie użyje. Zapisz go jako np. 6–12.</div>}
                      <div className="lbl wide sub">{ruleLine(it)}</div>
                      <label className="lbl">Wariant<input className="field" placeholder="np. Smith, z pasem" value={it.variant ?? ''}
                        onChange={(e) => updItem(di, ii, { variant: e.target.value || null })} /></label>
                      <label className="lbl wide">Notatka<input className="field" placeholder="np. pauza na dole, tempo 3-0-1" value={it.note ?? ''}
                        onChange={(e) => updItem(di, ii, { note: e.target.value || null })} /></label>
                      <div className="lbl wide"><span>Alternatywy<small> · inne ćwiczenia na to miejsce, każde z własnym ciężarem</small></span>
                        <div className="chips">
                          {(it.alternatives ?? []).map((a, ai) => (
                            <span key={a.exerciseId} className="chip">{exName(a.exerciseId)}{' '}
                              <button className="linkbtn" aria-label={`Usuń alternatywę ${exName(a.exerciseId)}`}
                                onClick={() => updItem(di, ii, { alternatives: (it.alternatives ?? []).filter((_, k) => k !== ai) })}>×</button>
                            </span>
                          ))}
                        </div>
                        <div className="row" style={{ gap: 8 }}>
                          <input className="field" list="plan-exercises" placeholder="+ alternatywa, np. Podciąganie na maszynie" value={altAdd}
                            onChange={(e) => setAltAdd(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addAlt(di, ii)} />
                          <button className="btn small" onClick={() => addAlt(di, ii)} disabled={!altAdd.trim()}>Dodaj</button>
                        </div>
                      </div>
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
