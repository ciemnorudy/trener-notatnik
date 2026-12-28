import { useState } from 'react'
import type { ExerciseMode, Progression, PlanRuleDefault, Recipe } from '../db'
import { fmtNum, ladderOf, parseNum, parseRung, repsRange, repsWord, rulePreview, withPlanRule } from '../logic'
import { BottomSheet } from '../ui'
import { KINDS, repStepNote, ruleKind, ruleLine, type RuleKind } from './PlanRule'

/**
 * Panel progresji (makieta docs/ux-progresja, decyzja Pawła 29.12): wysuwana karta z wyborem rodzaju reguły,
 * tylko polami tego rodzaju, trybem „Własna” (zdanie z listami albo rozpisane kroki), reakcją na porażkę
 * i podglądem kolejnych treningów liczonym tym samym kodem co kratki na sali. Zmiany idą do szkicu planu;
 * zapisuje je dopiero „Zapisz jako wersję”.
 */

type Props = {
  scope: 'item' | 'plan'
  title: string
  /** Pozycja planu albo reguła planu jako recepta ({ progression, stepKg }). */
  value: Recipe
  planRule?: PlanRuleDefault | null
  mode?: ExerciseMode
  counterweight?: boolean
  onChange: (patch: Partial<Recipe>) => void
  onClose: () => void
}

const ITEM_KINDS: RuleKind[] = ['plan', 'double', 'together', 'linear', 'sum', 'none', 'custom']
const PLAN_KINDS: RuleKind[] = ['double', 'together', 'linear', 'none', 'custom']
const digits = (t: string) => t.replace(/\D/g, '')
const int = (t: string) => (digits(t) ? Number(digits(t)) : null)

export function ProgressionSheet({ scope, title, value: it, planRule, mode = 'weight', counterweight: cw = false, onChange, onClose }: Props) {
  const kind = ruleKind(it, scope === 'item')
  const [custom, setCustom] = useState(kind === 'custom' || kind === 'steps')
  const p = it.progression ?? null
  const common: Pick<Progression, 'fail' | 'historyKey' | 'breakDays'> = { fail: p?.fail ?? null, historyKey: p?.historyKey, breakDays: p?.breakDays ?? null }
  const setProg = (patch: Partial<Progression>) => onChange({ progression: { ...(p ?? { type: 'ladder' }), ...patch } as Progression })
  const shown: RuleKind = custom ? (kind === 'steps' ? 'steps' : 'custom') : kind
  const isItem = scope === 'item'

  const pick = (k: RuleKind) => {
    setCustom(k === 'custom')
    if (k === 'plan') return onChange({ progression: null, ladder: null })
    // własna reguła zamiast reguły planu: skok planu zostaje przy ćwiczeniu, żeby nic nie zniknęło po cichu (jedna zmiana naraz)
    const keep: Partial<Recipe> = isItem && kind === 'plan' && it.stepKg == null && !it.stepText && planRule?.stepKg != null ? { stepKg: planRule.stepKg } : {}
    const set = (progression: Progression, extra: Partial<Recipe> = { ladder: null }) => onChange({ ...keep, ...extra, progression })
    if (k === 'none') return set({ ...common, type: 'none' })    // reakcja na porażkę zostaje na powrót
    // „o ile powtórzeń” przechodzi między oboma rodzajami, a z „Jak w planie” bierze wartość planu (jak skok)
    const from = isItem && kind === 'plan' ? planRule?.progression ?? null : p
    const repStep = from?.type === 'ladder' ? from.repStep ?? null : null
    if (k === 'double') return set({ ...common, type: 'ladder', repStep })
    if (k === 'together') return set({ ...common, type: 'ladder', repStep, spread: 'all' })
    if (k === 'linear') return set({ ...common, type: 'linear', succNeeded: p?.type === 'linear' ? p.succNeeded ?? null : null })
    if (k === 'sum') {
      const r = repsRange(it.reps)
      return set({ ...common, type: 'sum', sumTarget: p?.sumTarget ?? (it.sets && r ? it.sets * r[1] : 30) })
    }
    if (k === 'custom') {
      const base = p ?? planRule?.progression ?? null
      const lad = base?.type === 'ladder' ? base : null
      set({ ...common, type: 'ladder', repStep: lad?.repStep ?? null, spread: lad?.spread ?? null }, {})
    }
  }

  // podgląd: pozycja z regułą planu; reguła planu na przykładzie
  const sample: Recipe = isItem ? withPlanRule(it, planRule)
    : { sets: 3, reps: p?.type === 'linear' ? '5' : '6–10', stepKg: it.stepKg ?? null, progression: p, load: null }
  const lines = shown === 'none' ? [] : rulePreview(sample, { counterweight: cw, mode })
  const kinds = [...(kind === 'staged' ? ['staged' as RuleKind] : []), ...(isItem ? ITEM_KINDS : PLAN_KINDS)]
  const planKind = ruleKind({ progression: planRule?.progression ?? null }, false)

  return (
    <BottomSheet title={`Progresja · ${title}`} onClose={onClose}>
      <p className="sub" style={{ margin: '0 0 8px' }}>Jak ma rosnąć cel na kolejnych treningach?</p>
      <div className="kindcards" role="radiogroup" aria-label="Rodzaj progresji">
        {kinds.map((k) => {
          const on = shown === k || (k === 'custom' && shown === 'steps')
          const desc = k === 'plan' ? `${KINDS[planKind].name}${repStepNote(planRule?.progression)}${planRule?.stepKg != null ? ` · skok ${fmtNum(planRule.stepKg)} kg` : ''}` : KINDS[k].desc
          return (
            <button key={k} type="button" role="radio" aria-checked={on} className={`kindcard ${on ? 'on' : ''}`} disabled={k === 'staged'}
              onClick={() => (on && k !== 'custom' ? undefined : pick(k))}>
              <b>{KINDS[k].name}{KINDS[k].std && <i> · {KINDS[k].std}</i>}</b>
              {(on || k === 'plan') && <small>{desc}</small>}
            </button>
          )
        })}
      </div>

      {/* pola wybranego rodzaju */}
      <div className="rulebox">
        {(shown === 'double' || shown === 'together' || shown === 'plan') && (
          <div className="rulefields">
            {isItem && <Sets it={it} onChange={onChange} />}
            {isItem && <Range it={it} onChange={onChange} />}
            {shown !== 'plan' && <RepStep p={p} setProg={setProg} />}
            <Step it={it} isItem={isItem} cw={cw} inherited={shown === 'plan' ? planRule?.stepKg ?? null : undefined} onChange={onChange} />
          </div>
        )}
        {shown === 'linear' && (
          <div className="rulefields">
            {isItem && <Sets it={it} onChange={onChange} />}
            {isItem && (
              // cel = góra przedziału; dół zostaje w planie, żeby powrót do „Powtórzenia, potem ciężar” nie zgubił przedziału
              <label className="lbl">powt.<input className="field" inputMode="numeric" placeholder="5" value={repsRange(it.reps)?.[1] ?? ''}
                onChange={(e) => {
                  const n = int(e.target.value), lo = repsRange(it.reps)?.[0]
                  onChange({ reps: n == null ? null : lo != null && lo < n ? `${lo}–${n}` : String(n) })
                }} /></label>
            )}
            <Step it={it} isItem={isItem} cw={cw} label="co trening" onChange={onChange} />
            {isItem && (repsRange(it.reps)?.[0] ?? 0) < (repsRange(it.reps)?.[1] ?? 0) && (
              <small className="sub wide">Cel to górna liczba: {it.sets ?? 3} × {repsRange(it.reps)![1]}. Przedział {it.reps} zostaje w planie.</small>
            )}
            {!isItem && <small className="sub wide">Ćwiczenia z „Jak w planie” i z przedziałem dostaną cel z górnej liczby, np. 3 × 6–10 → 3 × 10 i +kg po każdym udanym treningu.</small>}
          </div>
        )}
        {shown === 'sum' && (
          <div className="rulefields">
            <Sets it={it} onChange={onChange} />
            <label className="lbl">razem<input className="field" inputMode="numeric" placeholder="30" value={p?.sumTarget ?? ''}
              onChange={(e) => setProg({ sumTarget: int(e.target.value) })} /></label>
            <Step it={it} isItem={isItem} cw={cw} onChange={onChange} />
          </div>
        )}
        {shown === 'none' && <p className="sub">Na sali kratki pokażą ostatni trening. Nic nie rośnie samo.</p>}
        {shown === 'staged' && <p className="sub">{ruleLine(it, cw)} Wybierz inny rodzaj, żeby go zastąpić.</p>}
        {shown === 'custom' && <Sentence it={it} isItem={isItem} cw={cw} onChange={onChange} setProg={setProg}
          onSteps={() => {
            const l = ladderOf({ ...it, ladder: null })
            const seed = l.length > 6 ? [l[0], l[Math.floor(l.length / 2)], l[l.length - 1]] : l
            onChange({ ladder: (seed.length ? seed : [{ sets: it.sets ?? 3, reps: 6 }, { sets: it.sets ?? 3, reps: 8 }]).map((r) => `${r.sets}x${r.reps}`),
              progression: { ...(p ?? { type: 'ladder' }), type: 'ladder', repStep: null, spread: null } })
          }} />}
        {shown === 'steps' && <Steps it={it} cw={cw} onChange={onChange} />}

        {shown !== 'none' && shown !== 'custom' && (
          <details className="faildet" open={!!p?.fail && p.fail.action.kind !== 'hold'}>
            <summary>Gdy nie wychodzi <small>· {failSummary(p)}</small></summary>
            <FailPick p={p} setProg={setProg} cw={cw} linear={shown === 'linear'} />
          </details>
        )}
      </div>

      {shown !== 'none' && (
        <div className="rulepreview">
          <div className="lbl"><span>Podgląd<small> · {isItem ? 'tak podpowiedzą kratki, jeśli każdy trening wyjdzie' : `przykład: ${p?.type === 'linear' ? `${sample.sets} × ${sample.reps}` : `${sample.sets} serie, ${sample.reps} powtórzeń`}`}</small></span></div>
          {lines.length ? (
            <ol>{lines.map((l, i) => <li key={i} className={l.jump ? 'jump' : l.end ? 'end' : ''}><span>{l.label}</span><span>{l.text}</span></li>)}</ol>
          ) : <p className="sub warn">{isItem ? 'Uzupełnij serie i przedział powtórzeń — wtedy podgląd pokaże kolejne treningi.' : 'Brak podglądu dla tej reguły.'}</p>}
          <p className="sub">{ruleLine(sample, cw)}</p>
        </div>
      )}

      {!isItem && <p className="sub">Dotyczy ćwiczeń z „Jak w planie”. Ćwiczenie z własnym skokiem zachowuje swój.</p>}
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 8 }}>
        <span className="sub">Zmiany zapiszesz przyciskiem „Zapisz” pod planem.</span>
        <button className="btn primary" onClick={onClose}>Gotowe</button>
      </div>
    </BottomSheet>
  )
}

function failSummary(p: Progression | null): string {
  const f = p?.fail
  if (!f || f.action.kind === 'hold') return 'nic nie rób'
  return f.action.kind === 'minus_pct' ? `po ${f.after} zejdź o ${fmtNum(f.action.pct)}%` : `po ${f.after} cofnij skok`
}

function Sets({ it, onChange }: { it: Recipe; onChange: Props['onChange'] }) {
  return <label className="lbl">serie<input className="field" inputMode="numeric" placeholder="3" value={it.sets ?? ''} onChange={(e) => onChange({ sets: int(e.target.value) || null })} /></label>
}

/** Od i do jak w wierszu planu: zapis „a–b”, także niepełny, żeby dało się zmieniać po kolei. */
function Range({ it, onChange }: { it: Recipe; onChange: Props['onChange'] }) {
  const parts = (it.reps ?? '').match(/^\s*(\d*)\s*[–—-]\s*(\d*)\s*$/)
  const [lo, hi] = parts ? [parts[1], parts[2]] : /^\s*\d+\s*$/.test(it.reps ?? '') ? [it.reps!.trim(), it.reps!.trim()] : ['', '']
  const set = (a: string, b: string) => onChange({ reps: digits(a) || digits(b) ? `${digits(a)}–${digits(b)}` : null })
  const bad = !!it.reps && !repsRange(it.reps)
  return (
    <>
      <label className="lbl">od<input className="field" inputMode="numeric" placeholder="4" value={lo} aria-invalid={bad} onChange={(e) => set(e.target.value, hi)} /></label>
      <label className="lbl">do<input className="field" inputMode="numeric" placeholder="6" value={hi} aria-invalid={bad} onChange={(e) => set(lo, e.target.value)} /></label>
    </>
  )
}

/** O ile powtórzeń rośnie cel na każdym treningu (kontrakt: rep_step 1–5, 1 = null). */
function RepStep({ p, setProg }: { p: Progression | null; setProg: (x: Partial<Progression>) => void }) {
  return (
    <label className="lbl">co trening
      <select className="field" value={p?.repStep ?? 1} aria-label="O ile powtórzeń co trening"
        onChange={(e) => setProg({ repStep: Number(e.target.value) === 1 ? null : Number(e.target.value) })}>
        {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>+{n}</option>)}
      </select>
    </label>
  )
}

/** Skok: kg (albo opis kroku przy pozycji, np. „lżejsza guma”). Pusty przy „Jak w planie” = skok planu. */
function Step({ it, isItem, cw, label = 'skok', inherited, onChange }: { it: Recipe; isItem: boolean; cw: boolean; label?: string; inherited?: number | null; onChange: Props['onChange'] }) {
  const cur = it.stepKg != null ? fmtNum(it.stepKg) : isItem ? it.stepText ?? '' : ''
  const ph = inherited != null ? `plan: ${fmtNum(inherited)}` : cw ? 'kg mniej, np. 5' : isItem ? 'kg, np. 2,5' : '2,5'
  return (
    <label className="lbl">{label}{cw ? ' (−kg)' : ' (kg)'}
      <input key={`st-${cur}`} className="field" inputMode={isItem ? 'text' : 'decimal'} placeholder={ph} defaultValue={cur}
        onBlur={(e) => {
          const t = e.target.value.trim(); const n = parseNum(t)
          onChange(n != null && n > 0 ? { stepKg: n, stepText: null } : isItem ? { stepKg: null, stepText: t || null } : { stepKg: null })
        }} />
    </label>
  )
}

/** Reakcja na porażkę: nic nie rób (domyślnie) · po N cofnij skok · po N zejdź o X %. */
function FailPick({ p, setProg, cw, linear, sentence = false }: { p: Progression | null; setProg: (x: Partial<Progression>) => void; cw: boolean; linear?: boolean; sentence?: boolean }) {
  const f = p?.fail && p.fail.action.kind !== 'hold' ? p.fail : null
  const k = f?.action.kind ?? 'nothing'
  // pola liczb jako szkic: dają się wyczyścić i wpisać od nowa; do reguły trafiają po wyjściu z pola, w granicach kontraktu
  const [afterTxt, setAfterTxt] = useState(String(f?.after ?? 2))
  const [pctTxt, setPctTxt] = useState(String(f?.action.pct ?? 10))
  const after = Math.min(9, Math.max(1, int(afterTxt) ?? 2))
  const pct = Math.min(50, Math.max(1, int(pctTxt) ?? 10))
  const set = (kind: string, n = after, x = pct) =>
    setProg({ fail: kind === 'nothing' ? null : { after: n, action: { kind: kind as 'back_to_prev' | 'minus_pct', pct: kind === 'minus_pct' ? x : null, roundKg: kind === 'minus_pct' ? 2.5 : null } } })
  // „nic nie rób” zostaje „nic nie rób”: liczba treningów to wtedy tylko szkic na później
  const commit = () => { setAfterTxt(String(after)); setPctTxt(String(pct)); if (k !== 'nothing') set(k) }
  const N = <input className="field s" inputMode="numeric" aria-label="Ile treningów z rzędu (1–9)" value={afterTxt}
    onChange={(e) => setAfterTxt(digits(e.target.value))} onBlur={commit} />
  const P = <input className="field s" inputMode="numeric" aria-label="O ile procent (1–50)" value={pctTxt}
    onChange={(e) => setPctTxt(digits(e.target.value))} onBlur={commit} />
  const what = linear ? 'nie zrobisz celu' : 'choć jedna seria spadnie poniżej dołu przedziału'
  if (sentence) {
    return (
      <p className="sentence">Gdy {N} {after === 1 ? 'trening nie wyjdzie' : 'treningi z rzędu nie wyjdą'}:{' '}
        <select className="field s" value={k} aria-label="Gdy nie wychodzi" onChange={(e) => set(e.target.value)}>
          <option value="nothing">nic nie rób — zostań na celu</option>
          <option value="back_to_prev">cofnij skok</option>
          <option value="minus_pct">{cw ? 'dodaj odciążenia' : 'zejdź'} o procent</option>
        </select>
        {k === 'minus_pct' && <> {P} %</>}.
      </p>
    )
  }
  return (
    <div className="failpick">
      <label className="opt"><input type="radio" name="fail" checked={k === 'nothing'} onChange={() => set('nothing')} />
        <span>Nic nie rób<small className="sub"> · zostajesz na tym celu, dopóki go nie zrobisz</small></span></label>
      <label className="opt"><input type="radio" name="fail" checked={k === 'back_to_prev'} onChange={() => set('back_to_prev')} />
        <span>Po {k === 'back_to_prev' ? N : after} nieudanych z rzędu cofnij skok</span></label>
      <label className="opt"><input type="radio" name="fail" checked={k === 'minus_pct'} onChange={() => set('minus_pct')} />
        <span>Po {k === 'minus_pct' ? N : after} nieudanych {cw ? 'dodaj odciążenia' : 'zejdź'} o {k === 'minus_pct' ? P : pct} %</span></label>
      <small className="sub">Trening nie wyszedł = {what}, na tym samym ciężarze.</small>
    </div>
  )
}

/** Własna — zdanie z listami: o ile, gdzie, co po górze i co przy porażce. Kroki ręcznie — osobny widok. */
function Sentence({ it, isItem, cw, onChange, setProg, onSteps }: { it: Recipe; isItem: boolean; cw: boolean; onChange: Props['onChange']; setProg: (x: Partial<Progression>) => void; onSteps: () => void }) {
  const p = it.progression
  const r = repsRange(it.reps)
  const parts = (it.reps ?? '').match(/^\s*(\d*)\s*[–—-]\s*(\d*)\s*$/)
  const [lo, hi] = parts ? [parts[1], parts[2]] : r ? [String(r[0]), String(r[1])] : ['', '']
  const setRange = (a: string, b: string) => onChange({ reps: digits(a) || digits(b) ? `${digits(a)}–${digits(b)}` : null })
  const step = it.stepKg != null ? fmtNum(it.stepKg) : ''
  return (
    <div className="sentence">
      <p>Co trening dodaj{' '}
        <select className="field s" value={p?.repStep ?? 1} aria-label="O ile powtórzeń" onChange={(e) => setProg({ repStep: Number(e.target.value) === 1 ? null : Number(e.target.value) })}>
          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} {repsWord(n)}</option>)}
        </select>{' '}w{' '}
        <select className="field s" value={p?.spread ?? 'weakest'} aria-label="W której serii" onChange={(e) => setProg({ spread: e.target.value === 'all' ? 'all' : null })}>
          <option value="weakest">najsłabszej serii</option><option value="all">każdej serii</option>
        </select>.
      </p>
      {isItem ? (
        <p>Gdy wszystkie{' '}
          <input className="field s" inputMode="numeric" aria-label="Serie" placeholder="3" value={it.sets ?? ''} onChange={(e) => onChange({ sets: int(e.target.value) || null })} />{' '}
          serie dojdą do{' '}
          <input className="field s" inputMode="numeric" aria-label="Powtórzenia do" placeholder="6" value={hi} onChange={(e) => setRange(lo, e.target.value)} />:{' '}
          {cw ? 'zdejmij' : 'dodaj'}{' '}
          <input key={`sk-${step}`} className="field s" inputMode="decimal" aria-label="Skok kg" placeholder="2,5" defaultValue={step}
            onBlur={(e) => { const n = parseNum(e.target.value); onChange(n != null && n > 0 ? { stepKg: n, stepText: null } : { stepKg: null }) }} /> kg{' '}
          i wróć do{' '}
          <input className="field s" inputMode="numeric" aria-label="Powtórzenia od" placeholder="4" value={lo} onChange={(e) => setRange(e.target.value, hi)} />.
        </p>
      ) : (
        <p>Gdy wszystkie serie dojdą do góry przedziału: {cw ? 'zdejmij' : 'dodaj'}{' '}
          <input key={`sk-${step}`} className="field s" inputMode="decimal" aria-label="Skok kg" placeholder="2,5" defaultValue={step}
            onBlur={(e) => { const n = parseNum(e.target.value); onChange({ stepKg: n != null && n > 0 ? n : null }) }} /> kg i wróć na dół.
        </p>
      )}
      <FailPick p={p ?? null} setProg={setProg} cw={cw} sentence />
      <small className="sub">Puste kg = po dojściu do góry zostajesz i sam decydujesz.</small>
      {isItem && <button type="button" className="btn small ghost" onClick={onSteps}>Rozpisz kroki ręcznie ›</button>}
    </div>
  )
}

/** Własna — kroki: kolejne serie × powtórzenia; po ostatnim skok i od początku (puste kg = zostań). */
function Steps({ it, cw, onChange }: { it: Recipe; cw: boolean; onChange: Props['onChange'] }) {
  const [rows, setRows] = useState(() => (it.ladder ?? []).map((x) => parseRung(x)).filter((x): x is { sets: number; reps: number } => !!x).map((r) => ({ sets: String(r.sets), reps: String(r.reps) })))
  const write = (next: { sets: string; reps: string }[]) => {
    setRows(next)
    const ok = next.filter((r) => Number(r.sets) > 0 && Number(r.reps) > 0).map((r) => `${Number(r.sets)}x${Number(r.reps)}`)
    onChange({ ladder: ok.length ? ok : null, progression: { ...(it.progression ?? {}), type: 'ladder', repStep: null, spread: null } as Progression })
  }
  const step = it.stepKg != null ? fmtNum(it.stepKg) : ''
  return (
    <div className="steps">
      <div className="lbl"><span>Kolejne kroki<small> · krok zaliczony = tyle serii, każda z co najmniej tyloma powtórzeniami</small></span></div>
      {rows.map((r, i) => (
        <div key={i} className="steprow">
          <span className="sub">{i + 1}</span>
          <input className="field s" inputMode="numeric" aria-label={`Krok ${i + 1}: serie`} value={r.sets} onChange={(e) => write(rows.map((x, k) => (k === i ? { ...x, sets: digits(e.target.value) } : x)))} />
          <span>×</span>
          <input className="field s" inputMode="numeric" aria-label={`Krok ${i + 1}: powtórzenia`} value={r.reps} onChange={(e) => write(rows.map((x, k) => (k === i ? { ...x, reps: digits(e.target.value) } : x)))} />
          <button type="button" className="linkbtn small" aria-label={`Usuń krok ${i + 1}`} onClick={() => write(rows.filter((_, k) => k !== i))}>usuń</button>
        </div>
      ))}
      <button type="button" className="btn small" onClick={() => { const l = rows[rows.length - 1]; write([...rows, { sets: l?.sets ?? '3', reps: l ? String(Number(l.reps || 0) + 1) : '6' }]) }}>+ krok</button>
      <p className="sentence">Po ostatnim kroku: od początku, {cw ? 'odciążenie mniejsze o' : 'ciężar większy o'}{' '}
        <input key={`sk-${step}`} className="field s" inputMode="decimal" aria-label="Skok kg" placeholder="2,5" defaultValue={step}
          onBlur={(e) => { const n = parseNum(e.target.value); onChange(n != null && n > 0 ? { stepKg: n, stepText: null } : { stepKg: null }) }} /> kg.
        <small className="sub"> Puste = zostajesz na ostatnim kroku.</small>
      </p>
      <button type="button" className="btn small ghost" onClick={() => onChange({ ladder: null })}>‹ Usuń kroki — wróć do zdania</button>
    </div>
  )
}
