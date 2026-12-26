import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from '../data'
import { db } from '../db'
import { fmtDate } from '../logic'
import { download, useSetting, useToast } from '../ui'
import Account from './Account'

export default function Settings() {
  const [wake, setWake] = useSetting('wakeLock', true)
  const [theme, setTheme] = useSetting<'system' | 'light' | 'dark'>('theme', 'system')
  const [lastExport, setLastExport] = useSetting<string | null>('lastExport', null)
  const counts = useLiveQuery(async () => ({
    sessions: (await db.sessions.toArray()).filter((s) => !s.deletedAt).length,
    changes: await db.changes.count(),
  }), [])
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const [wipe, setWipe] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const toast = useToast()

  useEffect(() => { navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null)) }, [])

  const stamp = new Date().toISOString().slice(0, 10)
  const exportJson = async () => {
    download(`trener-${stamp}.json`, JSON.stringify(await data.exportAll(), null, 1), 'application/json')
    setLastExport(new Date().toISOString())
  }
  const exportContract = async () => {
    download(`trener-kontrakt-${stamp}.json`, JSON.stringify(await data.exportContract(), null, 1), 'application/json')
    setLastExport(new Date().toISOString())
  }
  const exportCsv = async () => download(`trener-serie-${stamp}.csv`, '\ufeff' + (await data.exportCsv()), 'text/csv')
  const importFile = async (f: File) => {
    try {
      const c = await data.importAll(JSON.parse(await f.text()))
      toast({ text: `Wczytano: ${c.sessions} sesji, ${c.entries} ćwiczeń, ${c.plans} planów${c.measurements ? `, ${c.measurements} pomiarów` : ''}${c.phases ? `, ${c.phases} faz` : ''}` })
    } catch (e) {
      toast({ text: `Nie wczytano: ${(e as Error).message}` })
    }
  }
  const askPersist = async () => setPersisted((await navigator.storage?.persist?.()) ?? null)

  return (
    <div className="stack" style={{ maxWidth: 620 }}>
      <h1>Ustawienia</h1>

      <div className="panel">
        <div className="set">
          <span>Ekran nie gaśnie podczas sesji<small>Działa, gdy przeglądarka na to pozwala.</small></span>
          <button className={`switch ${wake ? 'on' : ''}`} role="switch" aria-checked={wake} aria-label="Ekran nie gaśnie" onClick={() => setWake(!wake)} />
        </div>
        <div className="set">
          <span>Motyw</span>
          <div className="seg">
            {(['system', 'light', 'dark'] as const).map((t) => (
              <button key={t} className={theme === t ? 'on' : ''} onClick={() => setTheme(t)}>
                {t === 'system' ? 'jak system' : t === 'light' ? 'jasny' : 'ciemny'}
              </button>
            ))}
          </div>
        </div>
      </div>

      <Account />

      <div className="panel stack">
        <h2 style={{ margin: 0 }}>Twoje dane</h2>
        <p className="sub" style={{ margin: 0 }}>
          Na tym urządzeniu: {counts?.sessions ?? 0} sesji, {counts?.changes ?? 0} wpisów w historii zmian.
          Eksport to Twoja kopia niezależna od serwera.
        </p>
        <div className="set">
          <span>Ostatni eksport<small>{lastExport ? fmtDate(lastExport, true) : 'jeszcze nie było'}</small></span>
          <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <button className="btn small primary" onClick={exportJson}>Eksport JSON</button>
            <button className="btn small" onClick={exportCsv}>CSV</button>
            <button className="btn small" onClick={exportContract} title="Format wymiany: kontrakty trener.session/3 i trener.program/2">Format wymiany</button>
          </span>
        </div>
        <div className="set">
          <span>Wczytaj plik<small>Kopia z eksportu albo import historii. Scala, niczego nie kasuje.</small></span>
          <button className="btn small" onClick={() => file.current?.click()}>Wybierz plik</button>
          <input ref={file} type="file" accept="application/json,.json" hidden
            onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = '' }} />
        </div>
        <div className="set">
          <span>Trwałe przechowywanie<small>{persisted === null ? 'przeglądarka nie podaje' : persisted ? 'włączone: przeglądarka nie usunie danych sama' : 'niewłączone'}</small></span>
          {persisted === false && <button className="btn small" onClick={askPersist}>Włącz</button>}
        </div>
      </div>

      <div className="panel stack">
        <h3 style={{ margin: 0 }}>Usuń wszystkie dane z tego urządzenia</h3>
        <p className="sub" style={{ margin: 0 }}>Nieodwracalne. Najpierw zrób eksport. Wpisz USUŃ, żeby potwierdzić.</p>
        <div className="row" style={{ gap: 8 }}>
          <input className="field" value={wipe} onChange={(e) => setWipe(e.target.value)} placeholder="USUŃ" />
          <button className="btn danger" disabled={wipe !== 'USUŃ'} onClick={async () => { await data.wipeAll(); setWipe(''); toast({ text: 'Dane usunięte' }) }}>Usuń</button>
        </div>
      </div>

      <p className="sub">Trener · notatnik · wersja {__APP_VERSION__}</p>
    </div>
  )
}
