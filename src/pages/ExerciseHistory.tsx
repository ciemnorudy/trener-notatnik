import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { db } from '../db'
import { MEASURES, entryValue, fmtNum, fmtSets, loadLabel, pickMeasure, plural, progressPoints, sessionLabel } from '../logic'
import ProgressChart from '../chart'
import { go } from '../ui'
import { MODES } from './Exercises'

/** Wiersz arkusza na telefonie: wszystkie sesje jednego ćwiczenia, od najnowszej. Tylko podgląd, bez ocen. */
export default function ExerciseHistory({ id }: { id: string }) {
  const exercise = useLiveQuery(() => db.exercises.get(id), [id])
  const rows = useLiveQuery(() => data.exerciseHistory(id), [id])
  if (rows === undefined) return null

  const mode = exercise?.mode ?? 'weight'
  const levels = mode === 'assist' ? exercise?.levels ?? [] : []
  const measure = pickMeasure(rows, mode, exercise?.counterweight, levels)
  const points = progressPoints(rows, measure, levels)
  const show = (v: number) => (measure === 'level' ? levels[v - 1] : fmtNum(v))
  const how = [MODES.find((m) => m.id === mode)?.label, exercise?.counterweight ? 'kg = odciążenie' : null].filter(Boolean).join(' · ')

  return (
    <div className="stack" style={{ maxWidth: 640 }}>
      <a className="back" href="#/historia">‹ Historia</a>
      <h1 style={{ marginBottom: 0 }}>{exercise?.name ?? id}</h1>
      <div className="sub">
        {plural(rows.length, 'sesja', 'sesje', 'sesji')} · {how}
        {exercise?.counterweight && ` · kolumna „${loadLabel(mode, true)}”: mniej kg = mniejsza pomoc maszyny`}
        {levels.length > 0 && ` · gumy od najłatwiejszej: ${levels.join(' → ')}`}
      </div>
      {points.length >= 2 && (
        <div className="panel stack" style={{ gap: 6 }}>
          <h3 style={{ margin: 0 }}>{MEASURES[measure].label} {MEASURES[measure].unit && <span className="sub">({MEASURES[measure].unit})</span>}</h3>
          <ProgressChart points={points} measure={measure} levels={levels} />
          <small className="sub">{MEASURES[measure].help}</small>
        </div>
      )}
      {!rows.length && <div className="panel empty">To ćwiczenie nie ma jeszcze zapisanych serii.</div>}
      <div className="stack">
        {rows.map(({ entry: e, session: s }) => {
          const sets = e.mode === 'text' ? e.text ?? '' : fmtSets(e.sets)
          const extra = [e.variant, ...e.events, e.swappedFrom ? `zamiast: ${e.swappedFrom}` : null].filter(Boolean).join(' · ')
          const sus = e.sets.some((x) => x.flag === 'suspect')
          const val = e.mode === 'text' ? null : entryValue(e.sets, measure, levels, e.variant)
          return (
            <button key={e.id} className="card" onClick={() => go(`/s/${s.id}/e/${e.id}`)}>
              <div className="row">
                <span className="exn">{sets || '—'}</span>
                <span className="sub">{val !== null && <>{MEASURES[measure].label} {show(val)} · </>}{sessionLabel(s)} · {s.dayName}</span>
              </div>
              {(extra || e.note.trim() || sus) && (
                <div className="prev">{[extra, e.note.trim(), sus ? 'wymaga uwagi' : null].filter(Boolean).join(' · ')}</div>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
