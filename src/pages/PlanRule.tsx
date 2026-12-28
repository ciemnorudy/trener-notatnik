import type { FailAction, Progression, Recipe } from '../db'
import { BREAK_DAYS, fmtNum, ladderOf, parseNum, parseStages } from '../logic'

/** Reguła progresji pozycji planu (trener.program/3, P2–P4): edytor i opis jednym zdaniem. */

const TYPES: { v: Progression['type']; label: string }[] = [
  { v: 'ladder', label: 'szczeble (podwójna progresja)' },
  { v: 'linear', label: 'liniowa: stałe serie × powtórzenia' },
  { v: 'sum', label: 'suma powtórzeń' },
  { v: 'staged', label: 'schematy (np. 5×3 → 6×2 → 10×1)' },
  { v: 'none', label: 'bez reguły — jak ostatnio' },
]
const ACTIONS: { v: FailAction['kind']; label: string }[] = [
  { v: 'back_to_prev', label: 'wróć do poprzedniego ciężaru' },
  { v: 'minus_pct', label: 'zejdź o procent' },
  { v: 'hold', label: 'zostań i odnotuj' },
]
const STAGE_RE = /^\d+\s*[x×]\s*\d+\+?$/

/** Reguła bez żadnych ustawień = brak pola (plan bez zmian, plik czysty). */
function clean(p: Progression): Progression | null {
  const empty = p.type === 'ladder' && !p.fail && (p.historyKey ?? 'exercise') === 'exercise' && p.breakDays == null
  return empty ? null : p
}

const actText = (a: FailAction, cw: boolean) =>
  a.kind === 'back_to_prev' ? 'wracasz do poprzedniego ciężaru'
    : a.kind === 'minus_pct' ? `${cw ? 'zwiększasz odciążenie' : 'schodzisz'} o ${fmtNum(a.pct ?? 0)}% (zaokrąglenie ${fmtNum(a.roundKg ?? 2.5)} kg)`
      : a.kind === 'next_stage' ? 'przechodzisz do następnego schematu' : 'zostajesz na tym ciężarze'

/** Buglog #6 i P2: reguła jednym zdaniem — to samo liczy znak wodny na sali (logic.progressionTarget). */
export function ruleLine(it: Recipe, counterweight = false): string {
  const p = it.progression
  const type = p?.type ?? 'ladder'
  const r = (x: { sets: number; reps: number }) => `${x.sets}×${x.reps}`
  const step = it.stepKg != null ? (counterweight ? `zmniejszasz odciążenie o ${fmtNum(it.stepKg)} kg` : `dokładasz ${fmtNum(it.stepKg)} kg`) : null
  const noStep = it.stepText ? `zostajesz, a podpowiedź przypomina krok z planu: ${it.stepText} (zmieniasz sam)` : 'zostajesz (wpisz skok, żeby dokładać)'
  const tail = [
    p?.fail ? `Po ${p.fail.after} ${p.fail.after === 1 ? 'sesji' : 'sesjach'} z rzędu poniżej pierwszego szczebla ${actText(p.fail.action, counterweight)}.` : '',
    (p?.historyKey ?? 'exercise') === 'variant' ? 'Liczy się tylko historia tego samego wariantu.' : p?.historyKey === 'slot' ? 'Liczy się tylko historia tej roli w planie.' : '',
    `Po przerwie dłuższej niż ${p?.breakDays ?? BREAK_DAYS} dni cel nie rośnie.`,
  ].filter(Boolean).join(' ')
  if (type === 'none') return 'Bez reguły: na sali kratki pokazują ostatnią sesję.'
  if (type === 'linear') {
    const reps = it.reps ? ladderOf({ ...it, ladder: null })[0] : null
    if (!it.sets || !reps) return 'Liniowa: podaj serie i powtórzenia (np. 3 × 5).'
    const need = Math.max(1, p?.succNeeded ?? 1)
    const goal = `${it.sets}×${it.reps!.split(/[–-]/).pop()!.trim()}`
    return `Liniowa: cel ${goal}. Po ${need === 1 ? 'zaliczonej sesji' : `${need} zaliczonych sesjach z rzędu`} ${step ?? noStep}. ${tail}`
  }
  if (type === 'sum') {
    if (!it.sets || !p?.sumTarget) return 'Suma: podaj serie i sumę powtórzeń (np. 3 serie, razem 30).'
    return `Suma: ${it.sets} serie, razem co najmniej ${p.sumTarget} powtórzeń na ciężarze roboczym → ${step ?? noStep}. ${tail}`
  }
  if (type === 'staged') {
    const st = parseStages(p?.stages)
    if (st.length < 2) return 'Schematy: podaj co najmniej dwa, np. 5x3+, 6x2+, 10x1+.'
    return `Schematy: ${st.map(r).join(' → ')}. Zaliczony schemat → ${step ?? noStep}, ten sam schemat. Niezaliczony → następny schemat na tym samym ciężarze; po ostatnim ${p?.onExhaust ? actText(p.onExhaust, counterweight) : 'zostajesz'}. ${tail}`
  }
  const own = (it.ladder ?? []).length > 0
  const range = it.reps ? it.reps.match(/(\d+)\s*[–—-]\s*(\d+)/) : null
  if (!own && it.sets && range) {
    const top = step ? `${step} i wracasz do ${range[1]} powtórzeń w każdej serii` : it.stepText ? `zostajesz, a podpowiedź przypomina krok z planu: ${it.stepText}` : 'zostajesz (wpisz skok, żeby dokładać)'
    return `Na każdym treningu dokładasz 1 powtórzenie w najsłabszej serii. Gdy wszystkie ${it.sets} serie dojdą do ${range[2]}: ${top}.`
  }
  const l = ladderOf(it)
  if (!l.length) return 'Podaj serie i przedział powtórzeń (np. 3 × 6–12) — wtedy na sali podpowiedź pokaże cel na dziś. Bez tego: jak ostatnio.'
  const steps = l.length > 6 ? `${r(l[0])} → ${r(l[1])} → … → ${r(l[l.length - 1])}` : l.map(r).join(' → ')
  const up = step ? `${step} i wracasz na ${r(l[0])}` : it.stepText ? `zostajesz na górze, a podpowiedź przypomina krok z planu: ${it.stepText} (zmieniasz sam)` : 'zostajesz na górze (wpisz skok, żeby dokładać)'
  return `Szczeble: ${steps}. Szczebel zaliczony = tyle serii na ciężarze roboczym, każda z co najmniej tyloma powtórzeniami. Po zaliczeniu ${r(l[l.length - 1])} ${up}. ${tail}`
}

/** Edytor reguły: typ, parametry typu, reakcja na porażkę, klucz historii, próg przerwy. */
export function RuleEditor({ value, onChange, toast }: { value: Progression | null | undefined; onChange: (p: Progression | null) => void; toast: (t: { text: string }) => void }) {
  const p: Progression = value ?? { type: 'ladder' }
  const set = (patch: Partial<Progression>) => onChange(clean({ ...p, ...patch }))
  const num = (t: string) => { const n = parseNum(t); return n != null && n > 0 ? n : null }
  const act = (kind: string, cur: FailAction | null | undefined): FailAction | null =>
    !kind ? null : { kind: kind as FailAction['kind'], pct: kind === 'minus_pct' ? cur?.pct ?? 10 : null, roundKg: kind === 'minus_pct' ? cur?.roundKg ?? 2.5 : null }
  const ActFields = ({ a, onA }: { a: FailAction; onA: (x: FailAction) => void }) => a.kind !== 'minus_pct' ? null : (
    <>
      <label className="lbl">o ile %<input className="field" inputMode="decimal" defaultValue={fmtNum(a.pct)} key={`pct-${a.pct}`}
        onBlur={(e) => onA({ ...a, pct: num(e.target.value) ?? 10 })} /></label>
      <label className="lbl">zaokrąglij do kg<input className="field" inputMode="decimal" defaultValue={fmtNum(a.roundKg ?? 2.5)} key={`rk-${a.roundKg}`}
        onBlur={(e) => onA({ ...a, roundKg: num(e.target.value) ?? 2.5 })} /></label>
    </>
  )
  return (
    <>
      <label className="lbl wide">Reguła progresji
        <select className="field" value={p.type} onChange={(e) => set({ type: e.target.value as Progression['type'] })}>
          {TYPES.map((t) => <option key={t.v} value={t.v}>{t.label}</option>)}
        </select>
      </label>
      {p.type === 'linear' && (
        <label className="lbl">Zaliczeń z rzędu przed skokiem<input className="field" inputMode="numeric" placeholder="1" defaultValue={p.succNeeded ?? ''} key={`sn-${p.succNeeded}`}
          onBlur={(e) => set({ succNeeded: num(e.target.value) ? Math.round(num(e.target.value)!) : null })} /></label>
      )}
      {p.type === 'sum' && (
        <label className="lbl">Suma powtórzeń<input className="field" inputMode="numeric" placeholder="np. 30" defaultValue={p.sumTarget ?? ''} key={`st-${p.sumTarget}`}
          onBlur={(e) => set({ sumTarget: num(e.target.value) ? Math.round(num(e.target.value)!) : null })} /></label>
      )}
      {p.type === 'staged' && (
        <>
          <label className="lbl wide"><span>Schematy<small> · od najłatwiejszego, np. 5x3+, 6x2+, 10x1+ (+ = ile się da w ostatniej)</small></span>
            <input className="field" defaultValue={(p.stages ?? []).join(', ')} key={`stg-${(p.stages ?? []).join(',')}`}
              onBlur={(e) => {
                const list = e.target.value.split(/[,;]+/).map((x) => x.trim()).filter(Boolean)
                const bad = list.filter((x) => !STAGE_RE.test(x))
                if (bad.length) toast({ text: 'Schemat zapisuj jako serie x powtórzenia, np. 5x3+. Pominięto: ' + bad.join(', ') })
                set({ stages: list.filter((x) => STAGE_RE.test(x)).map((x) => x.replace(/\s+/g, '').replace('×', 'x')) })
              }} /></label>
          <label className="lbl">Po ostatnim schemacie
            <select className="field" value={p.onExhaust?.kind ?? ''} onChange={(e) => set({ onExhaust: act(e.target.value, p.onExhaust) })}>
              <option value="">zostań</option>
              {ACTIONS.map((a) => <option key={a.v} value={a.v}>{a.label}</option>)}
            </select>
          </label>
          {p.onExhaust && <ActFields a={p.onExhaust} onA={(x) => set({ onExhaust: x })} />}
        </>
      )}
      {p.type !== 'none' && (
        <>
          <label className="lbl">Gdy nie wychodzi
            <select className="field" value={p.fail?.action.kind ?? ''} onChange={(e) => {
              const a = act(e.target.value, p.fail?.action)
              set({ fail: a ? { after: p.fail?.after ?? 2, action: a } : null })
            }}>
              <option value="">nic — jak dotąd</option>
              {ACTIONS.map((a) => <option key={a.v} value={a.v}>{a.label}</option>)}
            </select>
          </label>
          {p.fail && (
            <>
              <label className="lbl">po ilu sesjach z rzędu<input className="field" inputMode="numeric" defaultValue={p.fail.after} key={`fa-${p.fail.after}`}
                onBlur={(e) => set({ fail: { ...p.fail!, after: Math.max(1, Math.round(num(e.target.value) ?? 2)) } })} /></label>
              <ActFields a={p.fail.action} onA={(x) => set({ fail: { ...p.fail!, action: x } })} />
            </>
          )}
          <label className="lbl">Historia do celu
            <select className="field" value={p.historyKey ?? 'exercise'} onChange={(e) => set({ historyKey: e.target.value as Progression['historyKey'] })}>
              <option value="exercise">całe ćwiczenie</option>
              <option value="variant">ten sam wariant</option>
              <option value="slot">ta sama rola w planie</option>
            </select>
          </label>
          <label className="lbl">Przerwa wstrzymuje wzrost po (dni)<input className="field" inputMode="numeric" placeholder={String(BREAK_DAYS)}
            defaultValue={p.breakDays ?? ''} key={`bd-${p.breakDays}`}
            onBlur={(e) => set({ breakDays: num(e.target.value) ? Math.round(num(e.target.value)!) : null })} /></label>
        </>
      )}
    </>
  )
}
