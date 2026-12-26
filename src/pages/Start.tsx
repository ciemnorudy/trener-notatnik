import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { db, type Entry, type Session } from '../db'
import { dayShort, fmtDate, fmtSet, fmtTime, hasSetData, sessionTitle } from '../logic'
import { BottomSheet, go, useSetting } from '../ui'
import { SETUP_STEPS, type SetupDraft } from '../setup'
import Setup, { DISMISS_KEY, DRAFT_KEY } from './Setup'

function greeting() {
  const h = new Date().getHours()
  return h < 5 ? 'Dobranoc' : h < 12 ? 'Dzień dobry' : h < 18 ? 'Cześć' : 'Dobry wieczór'
}

const when = (s: Session) => (s.startedAt ? fmtDate(s.startedAt) : s.dateNote ?? 'bez daty')

/** P1/T16: podgląd sesji w układzie arkusza — wiersz to ćwiczenie, kolumna to seria. */
export function SessionGrid({ entries }: { entries: Entry[] }) {
  const cols = Math.max(1, ...entries.map((e) => (e.mode === 'text' ? 0 : e.sets.filter(hasSetData).length)))
  return (
    <div className="sheet-wrap">
      <table className="sheet grid-prev">
        <thead><tr><th />{Array.from({ length: cols }, (_, i) => <th key={i}>{i + 1}</th>)}</tr></thead>
        <tbody>
          {entries.map((e) => {
            const name = e.nameSnapshot ?? e.exerciseId
            const sets = e.sets.filter(hasSetData)
            const whole = e.mode === 'text' ? e.text?.trim() || '—' : !sets.length ? (e.events.includes('Skip') ? 'pominięte' : '—') : null
            return (
              <tr key={e.id}>
                <td>{name}{e.variant ? <span className="n">{e.variant}</span> : null}</td>
                {whole !== null ? <td colSpan={cols} className="m">{whole}</td>
                  : Array.from({ length: cols }, (_, i) => {
                    const s = sets[i]
                    return <td key={i} className={!s || s.skipped ? 'm' : ''}>{!s ? '' : s.skipped ? '–' : fmtSet(s)}</td>
                  })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export default function Start() {
  const plan = useLiveQuery(() => data.currentPlan(), [])
  const open = useLiveQuery(() => data.openSession(), [])
  const last = useLiveQuery(() => data.lastSession(), [])
  const recent = useLiveQuery(async () => (await data.sessionsDesc()).filter((s) => !!s.endedAt || s.source !== 'app').slice(0, 3), [])
  const loaded = useLiveQuery(() => db.plans.count(), [])
  const [peek, setPeek] = useState<Session | null>(null)
  const peekEntries = useLiveQuery(async () => (peek ? data.sessionEntries(peek.id) : []), [peek?.id])
  const sessions = useLiveQuery(() => db.sessions.count(), [])
  const [draft, setDraft] = useSetting<SetupDraft | null>(DRAFT_KEY, null)
  const [dismissed] = useSetting(DISMISS_KEY, false)

  if (loaded === undefined || sessions === undefined) return null
  // §10.1: pierwsze otwarcie (bez planu, sesji i szkicu) zaczyna się od kreatora — „Pomiń” wraca do zwykłego Startu
  if (!plan && !loaded && !sessions && !draft && !dismissed) return <Setup step={2} inline />

  const start = async (dayId: string) => {
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {})
    if (open && open.dayId === dayId) return go(`/s/${open.id}`)
    const s = await data.startSession(plan, dayId)
    go(`/s/${s.id}`)
  }

  const next = plan ? data.nextDayId(plan, last) : null

  return (
    <div className="stack" style={{ maxWidth: 560 }}>
      <div className="sub">{fmtDate(new Date().toISOString(), true)}</div>
      <h1>{greeting()}</h1>

      {open && (
        <button className="big primary" onClick={() => go(`/s/${open.id}`)}>
          <div className="k">Wróć do sesji</div>
          <div className="d">{sessionTitle(open)} · od {fmtTime(open.startedAt ?? open.updatedAt)}</div>
        </button>
      )}

      {draft && (
        <div className="panel stack">
          <button className="big primary" onClick={() => go(`/konfiguracja/${draft.step}${draft.step >= 4 ? `/${draft.dayIdx}` : ''}`)}>
            <div className="k">Dokończ konfigurację</div>
            <div className="d">krok {draft.step} z {SETUP_STEPS} · {draft.name}</div>
          </button>
          <button className="btn ghost small" style={{ alignSelf: 'flex-start' }} onClick={() => setDraft(null)}>Porzuć szkic</button>
        </div>
      )}

      {!plan && !draft && (
        <div className="panel empty">
          <h2>Zacznij od planu</h2>
          <p>Treningi (A, B, C…) i ćwiczenia w nich. Na sali nie wpisujesz już nazw.</p>
          <a className="btn primary" href="#/konfiguracja/2">Ułóż plan krok po kroku</a>
          <p className="sub" style={{ marginTop: 10 }}><a href="#/plan/nowy">albo otwórz pusty edytor planu</a></p>
          <p className="sub" style={{ marginTop: 18 }}>
            Masz kopię albo import historii? <a href="#/ustawienia">Wczytaj plik w Ustawieniach</a>.
          </p>
        </div>
      )}

      {plan && !open && plan.days.map((d) => (
        (
          <button key={d.id} className={`big day ${!open && d.id === next ? 'primary' : ''}`} onClick={() => start(d.id)}>
            <div className="k">{d.name}</div>
          </button>
        )
      ))}

      {!!recent?.length && (
        <div className="recent">
          <h3 className="label">Ostatnio</h3>
          {recent.map((s) => (
            <button key={s.id} className="rl" onClick={() => setPeek(s)}>
              <span><b>{dayShort(s.dayName)}</b> · {when(s)}</span><span className="sub">›</span>
            </button>
          ))}
        </div>
      )}

      {peek && (
        <BottomSheet title={`${peek.dayName} · ${when(peek)}`}
          aside={peek.startedAt && peek.endedAt ? `${fmtTime(peek.startedAt)}–${fmtTime(peek.endedAt)}` : undefined}
          onClose={() => setPeek(null)}>
          <SessionGrid entries={peekEntries ?? []} />
          {peek.note?.trim() && <div className="sub">„{peek.note.trim()}”</div>}
          <div className="row">
            <button className="btn ghost small" onClick={() => setPeek(null)}>Zamknij</button>
            <a className="btn ghost small" href={`#/s/${peek.id}`}>Cała sesja ›</a>
          </div>
        </BottomSheet>
      )}
    </div>
  )
}
