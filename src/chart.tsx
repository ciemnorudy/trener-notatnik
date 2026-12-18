import { useEffect, useRef, useState, type ReactNode } from 'react'
import { MEASURES, fmtNum, fmtSets, sessionLabel, type Measure, type ProgressPoint } from './logic'
import { go } from './ui'

/**
 * Wykres progresu jednego ćwiczenia: linia na wariant (kolor idzie za wariantem, nie za rangą),
 * oś Y od danych, nie od zera (jak w arkuszu), dopasowana sama. Najechanie = szczegóły sesji. Bez ocen i rekordów.
 */
const SLOTS = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)']
export const MAX_SERIES = SLOTS.length

/** Na wykresie najwyżej 4 ostatnio używane warianty; kolor według kolejności ich pojawienia się, więc stały w obrębie wykresu. */
export function seriesOf(points: { series: string }[]): { shown: string[]; hidden: string[] } {
  const byRecency: string[] = []
  for (const p of [...points].reverse()) if (!byRecency.includes(p.series)) byRecency.push(p.series)
  const keep = new Set(byRecency.slice(0, MAX_SERIES))
  const order: string[] = []
  for (const p of points) if (keep.has(p.series) && !order.includes(p.series)) order.push(p.series)
  return { shown: order, hidden: byRecency.slice(MAX_SERIES) }
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

function niceTicks(min: number, max: number, count = 4): number[] {
  const raw = (max - min) / count
  const mag = 10 ** Math.floor(Math.log10(raw || 1))
  const steps = [0.5, 1, 2, 2.5, 5, 10].map((m) => m * mag)
  let i = steps.findIndex((s) => s >= raw)
  if (i < 0) i = steps.length - 1
  const make = (step: number) => {
    const out: number[] = []
    for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(Math.round(v * 100) / 100)
    return out
  }
  let out = make(steps[i])
  while (out.length < 3 && i > 0) out = make(steps[--i])     // co najmniej 3 podziałki, żeby dało się odczytać skalę
  return out
}

/** Podpisy na końcach linii rozsunięte w pionie, żeby się nie nakładały. */
function spread(ys: number[], gap = 14): number[] {
  const idx = ys.map((y, i) => [y, i] as const).sort((a, b) => a[0] - b[0])
  const out = [...ys]
  let prev = -Infinity
  for (const [y, i] of idx) { out[i] = Math.max(y, prev + gap); prev = out[i] }
  return out
}

/** Punkt dowolnego wykresu liniowego: x rośnie w czasie, seria = wariant albo miara. */
export interface LinePoint { key: string; x: number; value: number; series: string; tip: ReactNode; href?: string }

export function LineChart({ points, unit, label, compact = false, xLabels, minPad = 0.5, hiddenNote, fmt = fmtNum, steps }: {
  points: LinePoint[]; unit: string; label: string; compact?: boolean; xLabels: [string, string]; minPad?: number
  hiddenNote?: (hidden: string[]) => ReactNode
  /** Podpis wartości (oś i dymek); domyślnie liczba. */
  fmt?: (v: number) => string
  /** Oś ze szczeblami (np. gumy): podziałki tylko na liczbach całkowitych 1…steps. */
  steps?: number
}) {
  const [wrap, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const { shown, hidden } = seriesOf(points)
  const plotted = points.filter((p) => shown.includes(p.series))
  const multi = shown.length > 1
  const endLabels = multi && !compact
  const H = compact ? 150 : 220
  const m = { t: 10, r: endLabels ? 84 : 14, b: 24, l: steps ? 70 : 44 }
  const W = Math.max(width, 200)

  if (plotted.length < 2) return <div ref={wrap} className="sub">Za mało danych na wykres (potrzebne co najmniej 2 punkty).</div>

  const vals = plotted.map((p) => p.value)
  let lo = Math.min(...vals), hi = Math.max(...vals)
  const pad = Math.max((hi - lo) * 0.12, minPad)
  lo -= pad; hi += pad
  const minX = Math.min(...plotted.map((p) => p.x))
  const spanX = Math.max(Math.max(...plotted.map((p) => p.x)) - minX, 1)
  const sx = (x: number) => m.l + ((x - minX) / spanX) * (W - m.l - m.r)
  const sy = (v: number) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b)
  const lasts = shown.map((v) => plotted.filter((p) => p.series === v).at(-1)!)
  const labelY = spread(lasts.map((p) => sy(p.value) + 4))

  const move = (ev: React.PointerEvent<SVGSVGElement>) => {
    const r = ev.currentTarget.getBoundingClientRect()
    const px = ((ev.clientX - r.left) / r.width) * W
    let best = 0
    plotted.forEach((p, i) => { if (Math.abs(sx(p.x) - px) < Math.abs(sx(plotted[best].x) - px)) best = i })
    setHover(best)
  }
  const h = hover === null ? null : plotted[hover]

  return (
    <div className="chart" ref={wrap}>
      {multi && (
        <div className="legend" aria-hidden>
          {shown.map((v, i) => <span key={v}><i style={{ background: SLOTS[i] }} />{v}</span>)}
        </div>
      )}
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img"
        aria-label={`${label}: ${plotted.length} punktów, od ${fmt(plotted[0].value)} do ${fmt(plotted[plotted.length - 1].value)} ${unit}`.trim()}
        onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)}
        onClick={() => !compact && h?.href && go(h.href)} style={{ cursor: !compact && h?.href ? 'pointer' : 'default' }}>
        {(steps ? Array.from({ length: steps }, (_, i) => i + 1).filter((t) => t >= lo && t <= hi) : niceTicks(lo, hi, 4)).map((t) => (
          <g key={t}>
            <line className="grid" x1={m.l} x2={W - m.r} y1={sy(t)} y2={sy(t)} />
            <text className="tick" x={m.l - 6} y={sy(t) + 4} textAnchor="end">{steps ? short(fmt(t)) : fmt(t)}</text>
          </g>
        ))}
        <text className="tick" x={m.l} y={H - 6}>{xLabels[0]}</text>
        <text className="tick" x={W - m.r} y={H - 6} textAnchor="end">{xLabels[1]}</text>
        {h && <line className="cross" x1={sx(h.x)} x2={sx(h.x)} y1={m.t} y2={H - m.b} />}
        {shown.map((v, i) => {
          const ps = plotted.filter((p) => p.series === v)
          const last = lasts[i]
          return (
            <g key={v}>
              {ps.length > 1 && (
                <polyline fill="none" stroke={SLOTS[i]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
                  points={ps.map((p) => `${sx(p.x)},${sy(p.value)}`).join(' ')} />
              )}
              {ps.map((p) => (
                <circle key={p.key} cx={sx(p.x)} cy={sy(p.value)} r={h === p ? 5 : compact ? 3 : 4}
                  fill={SLOTS[i]} stroke="var(--paper)" strokeWidth={2} />
              ))}
              {endLabels && <text className="end" x={sx(last.x) + 8} y={labelY[i]}>{v.length > 11 ? v.slice(0, 10) + '…' : v}</text>}
            </g>
          )
        })}
      </svg>
      {h && (
        <div className="tip" style={{ left: Math.min(Math.max(sx(h.x) - 90, 0), W - 190) }}>
          <b>{fmt(h.value)}{unit ? ` ${unit}` : ''}</b>
          {h.tip}
        </div>
      )}
      {hidden.length > 0 && hiddenNote?.(hidden)}
    </div>
  )
}

const short = (t: string) => (t.length > 9 ? t.slice(0, 8) + '…' : t)

/** Progres siły: punkty sesji jednego ćwiczenia, seria = wariant. Przy gumach oś = kolejność gum z ustawień ćwiczenia. */
export default function ProgressChart({ points, measure, compact = false, levels }: { points: ProgressPoint[]; measure: Measure; compact?: boolean; levels?: string[] }) {
  const byLevel = measure === 'level' && !!levels?.length
  const fmt = byLevel ? (v: number) => levels![Math.round(v) - 1] ?? fmtNum(v) : fmtNum
  const lines: LinePoint[] = points.map((p) => ({
    key: p.entry.id, x: p.x, value: p.value, series: p.variant, href: `/s/${p.session.id}/e/${p.entry.id}`,
    tip: <>{sessionLabel(p.session)} · {p.session.dayName}<br />{fmtSets(p.entry.sets)}{p.variant !== 'podstawowy' ? ` · ${p.variant}` : ''}</>,
  }))
  return (
    <LineChart points={lines} unit={MEASURES[measure].unit} label={MEASURES[measure].label} compact={compact}
      xLabels={['najstarsza', 'najnowsza']} minPad={measure === 'reps' || byLevel ? 1 : 0.5} fmt={fmt} steps={byLevel ? levels!.length : undefined}
      hiddenNote={(hidden) => <div className="sub">Starsze warianty poza wykresem (pokazuję {MAX_SERIES} ostatnio używane): {hidden.join(', ')} — są na liście sesji.</div>} />
  )
}
