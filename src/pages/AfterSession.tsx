import { useEffect, useState } from 'react'
import * as data from '../data'
import { seriesWord, type PlanDiff } from '../setup'
import { go, useToast } from '../ui'

/**
 * W5 (B14, decyzja D5): po zapisie sesji, tylko gdy różni się od planu — osobna decyzja przy każdej różnicy.
 * Domyślnie nic nie jest zaznaczone; „Zostaw plan bez zmian” niczego nie zapisuje.
 */
export default function AfterSession({ id }: { id: string }) {
  const [found, setFound] = useState<Awaited<ReturnType<typeof data.sessionDiffs>> | undefined>(undefined)
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const toast = useToast()
  useEffect(() => { data.sessionDiffs(id).then(setFound) }, [id])
  if (found === undefined) return null
  if (!found) return <div className="panel empty">Sesja zgadza się z planem. <a href="#/">Start</a></div>

  const toggle = (i: number) => { const n = new Set(picked); if (n.has(i)) n.delete(i); else n.add(i); setPicked(n) }
  const label = (d: PlanDiff) => (d.kind === 'swap' ? <>Zamień w planie <b>{d.replacesName}</b> na <b>{d.name}</b></>
    : d.kind === 'sets' ? <><b>{d.name}</b>: zrobione {d.to} {seriesWord(d.to!)}, w planie {d.from}. Zmień w planie na {d.to}</>
    : <>Dodaj <b>{d.name}</b> do treningu {found.dayName}</>)
  const apply = async () => {
    const p = await data.applySessionToPlan(id, found.diffs.filter((_, i) => picked.has(i)))
    go('/')
    toast({ text: p ? `Plan „${p.name}”: zapisano wersję ${p.version}` : 'Plan bez zmian' })
  }

  return (
    <div className="stack" style={{ maxWidth: 560 }}>
      <h1 style={{ margin: 0 }}>Sesja zapisana</h1>
      <p className="sub" style={{ margin: 0 }}>Ta sesja różni się od planu „{found.plan.name}”. Przenieść coś do planu?</p>
      <div className="panel stack" style={{ gap: 4 }}>
        {found.diffs.map((d, i) => (
          <label key={i} className="toggle">
            <input type="checkbox" checked={picked.has(i)} onChange={() => toggle(i)} />
            <span>{label(d)}{d.kind === 'swap' && <small> · serie i powtórzenia zostają z planu</small>}{d.kind === 'add' && <small> · bez serii i powtórzeń, uzupełnisz w edytorze</small>}{d.kind === 'sets' && <small> · powtórzenia i ciężar bez zmian</small>}</span>
          </label>
        ))}
      </div>
      <button className="btn primary block" onClick={apply} disabled={!picked.size}>Przenieś zaznaczone ({picked.size})</button>
      <button className="btn ghost block" onClick={() => go('/')}>Zostaw plan bez zmian</button>
      <small className="sub">Zmiana planu zapisuje się jako nowa wersja z powodem „po sesji”. Poprzednia zostaje w historii planu.</small>
    </div>
  )
}
