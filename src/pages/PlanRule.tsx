import type { FailAction, PlanRuleDefault, Recipe } from '../db'
import { BREAK_DAYS, fmtNum, ladderOf, parseRung, parseStages, repsWord } from '../logic'

/**
 * Reguła progresji w planie (trener.program/4): rodzaje do wyboru w panelu progresji, krótka linijka pod ćwiczeniem
 * i opis jednym zdaniem. Liczy zawsze logic.progressionTarget — tu tylko nazwy i teksty.
 */

export type RuleKind = 'plan' | 'double' | 'together' | 'linear' | 'sum' | 'none' | 'custom' | 'steps' | 'staged'

/** Nazwy prostym językiem; `std` = standardowa nazwa metody, małym drukiem. */
export const KINDS: Record<RuleKind, { name: string; desc: string; std?: string }> = {
  plan: { name: 'Jak w planie', desc: 'Reguła ustawiona dla całego planu.' },
  double: { name: 'Powtórzenia, potem ciężar', desc: 'Co trening +1 (albo więcej) powtórzeń w najsłabszej serii; gdy wszystkie serie dojdą do góry — skok kg i powrót na dół.', std: 'podwójna progresja' },
  together: { name: 'Powtórzenia razem, potem ciężar', desc: 'Wszystkie serie rosną naraz, np. o 1: 3×4 → 3×5 → 3×6 → skok.', std: 'podwójna progresja, wariant „równo”' },
  linear: { name: 'Ciężar co trening', desc: 'Stałe serie i powtórzenia, +kg na każdym udanym treningu.', std: 'progresja liniowa' },
  sum: { name: 'Suma powtórzeń', desc: 'Cel to łączna liczba powtórzeń w dowolnym rozkładzie; gdy ją zrobisz — skok kg.', std: 'progresja objętości' },
  none: { name: 'Bez progresji', desc: 'Kratki pokazują ostatni trening.' },
  custom: { name: 'Własna', desc: 'Sam ustawiasz, o ile rośnie cel, gdzie i co po górze — albo rozpisujesz kroki.' },
  steps: { name: 'Własna · kroki', desc: 'Rozpisane kolejne kroki serie × powtórzenia; po ostatnim skok i od początku.' },
  staged: { name: 'Schematy', desc: 'Schematy przy tym samym ciężarze (np. 5×3 → 6×2 → 10×1); porażka → następny schemat.', std: 'z pliku planu' },
}

/** Rodzaj reguły pozycji (albo reguły planu, gdy `inherit` = false). „O ile powtórzeń” to pole gotowego rodzaju, więc zdanie „Własna” otwiera się jako ten rodzaj. */
export function ruleKind(r: Pick<Recipe, 'ladder' | 'progression'>, inherit = true): RuleKind {
  if ((r.ladder ?? []).some((x) => parseRung(x))) return 'steps'
  const p = r.progression
  if (!p) return inherit ? 'plan' : 'double'
  if (p.type === 'ladder') return p.spread === 'all' ? 'together' : 'double'
  return p.type
}

const kg = (n: number | null | undefined) => `${fmtNum(n)} kg`

/** „+N powt.” przy regule planu, gdy cel rośnie o więcej niż 1 (pusty tekst przy +1). */
export function repStepNote(p: { type: string; repStep?: number | null } | null | undefined): string {
  const n = p?.type === 'ladder' ? p.repStep ?? 1 : 1
  return n !== 1 ? ` · +${n} powt.` : ''
}

/** Linijka pod ćwiczeniem w planie, np. „Powtórzenia, potem ciężar · skok 2,5 kg”. */
export function ruleChip(it: Recipe, plan: PlanRuleDefault | null | undefined): { text: string; own: boolean } {
  const kind = ruleKind(it)
  const own = kind !== 'plan'
  const eff: Recipe = own ? it : { ...it, progression: plan?.progression ?? null, stepKg: it.stepKg ?? plan?.stepKg ?? null }
  const k = own ? kind : ruleKind(eff, false)
  const step = eff.stepKg != null ? `skok ${kg(eff.stepKg)}` : eff.stepText ? `skok: ${eff.stepText}` : 'bez skoku'
  const n = eff.progression?.type === 'ladder' ? eff.progression.repStep ?? 1 : 1
  const detail =
    k === 'linear' ? (eff.stepKg != null ? `+${kg(eff.stepKg)} co trening` : 'bez skoku')
      : k === 'sum' ? `${eff.progression?.sumTarget ?? '?'} razem · ${step}`
        : k === 'none' ? ''
          : k === 'steps' ? `${(it.ladder ?? []).filter((x) => parseRung(x)).length} kroki · ${step}`
            : k === 'staged' ? `${parseStages(eff.progression?.stages).length} schematy`
              : (k === 'double' || k === 'together') && n !== 1 ? `+${n} powt. · ${step}`
                : step
  const fail = eff.progression?.fail && eff.progression.fail.action.kind !== 'hold' ? ' · gdy nie wychodzi: ' + (eff.progression.fail.action.kind === 'minus_pct' ? `−${fmtNum(eff.progression.fail.action.pct)}%` : 'cofnij skok') : ''
  const name = own ? KINDS[k].name : `${KINDS[k === 'plan' ? 'double' : k].name} · jak w planie`
  return { text: [name, detail].filter(Boolean).join(' · ') + fail, own }
}

const actText = (a: FailAction, cw: boolean) =>
  a.kind === 'back_to_prev' ? 'wracasz do poprzedniego ciężaru'
    : a.kind === 'minus_pct' ? `${cw ? 'zwiększasz odciążenie' : 'schodzisz'} o ${fmtNum(a.pct ?? 0)}% (zaokrąglenie ${fmtNum(a.roundKg ?? 2.5)} kg)`
      : a.kind === 'next_stage' ? 'przechodzisz do następnego schematu' : 'zostajesz na tym celu'

/** Buglog #6 i P2: reguła jednym zdaniem — to samo liczy znak wodny na sali (logic.progressionTarget). */
export function ruleLine(it: Recipe, counterweight = false): string {
  const p = it.progression
  const type = p?.type ?? 'ladder'
  const r = (x: { sets: number; reps: number }) => `${x.sets}×${x.reps}`
  const step = it.stepKg != null ? (counterweight ? `zmniejszasz odciążenie o ${fmtNum(it.stepKg)} kg` : `dokładasz ${fmtNum(it.stepKg)} kg`) : null
  const noStep = it.stepText ? `zostajesz, a podpowiedź przypomina krok z planu: ${it.stepText} (zmieniasz sam)` : 'zostajesz (wpisz skok, żeby dokładać)'
  const tail = [
    p?.fail && p.fail.action.kind !== 'hold'
      ? `Gdy ${p.fail.after} ${p.fail.after === 1 ? 'trening nie wyjdzie' : 'treningi z rzędu nie wyjdą'}: ${actText(p.fail.action, counterweight)}.`
      : 'Gdy nie wychodzi: zostajesz na tym samym celu, aż go zrobisz.',
    (p?.historyKey ?? 'exercise') === 'variant' ? 'Liczy się tylko historia tego samego wariantu.' : p?.historyKey === 'slot' ? 'Liczy się tylko historia tej roli w planie.' : '',
    `Po przerwie dłuższej niż ${p?.breakDays ?? BREAK_DAYS} dni cel nie rośnie.`,
  ].filter(Boolean).join(' ')
  if (type === 'none') return 'Bez reguły: na sali kratki pokazują ostatnią sesję.'
  if (type === 'linear') {
    const reps = it.reps ? ladderOf({ ...it, ladder: null })[0] : null
    if (!it.sets || !reps) return 'Ciężar co trening: podaj serie i powtórzenia (np. 3 × 5).'
    const need = Math.max(1, p?.succNeeded ?? 1)
    return `Cel ${it.sets}×${reps.reps}. Po ${need === 1 ? 'udanym treningu' : `${need} udanych treningach z rzędu`} ${step ?? noStep}. ${tail}`
  }
  if (type === 'sum') {
    if (!it.sets || !p?.sumTarget) return 'Suma: podaj serie i sumę powtórzeń (np. 3 serie, razem 30).'
    return `${it.sets} serie, razem co najmniej ${p.sumTarget} powtórzeń na ciężarze roboczym → ${step ?? noStep}. ${tail}`
  }
  if (type === 'staged') {
    const st = parseStages(p?.stages)
    if (st.length < 2) return 'Schematy: podaj co najmniej dwa, np. 5x3+, 6x2+, 10x1+.'
    return `Schematy: ${st.map(r).join(' → ')}. Zaliczony schemat → ${step ?? noStep}, ten sam schemat. Niezaliczony → następny schemat na tym samym ciężarze; po ostatnim ${p?.onExhaust ? actText(p.onExhaust, counterweight) : 'zostajesz'}. ${tail}`
  }
  const own = (it.ladder ?? []).some((x) => parseRung(x))
  const range = it.reps ? it.reps.match(/(\d+)\s*[–—-]\s*(\d+)/) : null
  if (!own && it.sets && range) {
    const n = Math.max(1, p?.repStep ?? 1)
    const add = `${n} ${repsWord(n)}`
    const where = p?.spread === 'all' ? 'w każdej serii (od najsłabszej)' : 'w najsłabszej serii'
    const top = step ? `${step} i wracasz do ${range[1]} powtórzeń w każdej serii` : noStep
    return `Na każdym treningu dokładasz ${add} ${where}. Gdy wszystkie ${it.sets} serie dojdą do ${range[2]}: ${top}. ${tail}`
  }
  const l = ladderOf(it)
  if (!l.length) return 'Podaj serie i przedział powtórzeń (np. 3 × 6–12) — wtedy na sali podpowiedź pokaże cel na dziś. Bez tego: jak ostatnio.'
  const steps = l.length > 6 ? `${r(l[0])} → ${r(l[1])} → … → ${r(l[l.length - 1])}` : l.map(r).join(' → ')
  const up = step ? `${step} i wracasz na ${r(l[0])}` : it.stepText ? `zostajesz na górze, a podpowiedź przypomina krok z planu: ${it.stepText} (zmieniasz sam)` : 'zostajesz na górze (wpisz skok, żeby dokładać)'
  return `Kroki: ${steps}. Krok zaliczony = tyle serii na ciężarze roboczym, każda z co najmniej tyloma powtórzeniami. Po ${r(l[l.length - 1])} ${up}. ${tail}`
}
