import { useLiveQuery } from 'dexie-react-hooks'
import { configured, signOut } from '../remote'
import { runSync, useSyncState, type SyncState } from '../syncEngine'
import { forgetOwnerIfEmpty, pendingCount } from '../sync'
import { fmtDate, fmtTime } from '../logic'
import { useToast } from '../ui'

export function syncLabel(s: SyncState, pending: number): string {
  switch (s.state) {
    case 'off': return 'Dane na tym urządzeniu'
    case 'loggedOut': return 'Bez konta · dane na tym urządzeniu'
    case 'syncing': return 'Synchronizuję…'
    case 'offline': return pending ? `Offline · ${pending} czeka na wysłanie` : 'Offline · zapisuję lokalnie'
    case 'error': return 'Synchronizacja nie powiodła się'
    default: return pending ? `${pending} czeka na wysłanie` : s.last ? `Zsynchronizowano ${when(s.last)}` : 'Połączono'
  }
}

function when(iso: string) {
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString() ? `o ${fmtTime(iso)}` : fmtDate(iso)
}

export default function Account() {
  const s = useSyncState()
  const pending = useLiveQuery(() => pendingCount(), [], 0)
  const toast = useToast()

  if (!configured) {
    return (
      <div className="panel stack">
        <h2 style={{ margin: 0 }}>Konto i synchronizacja</h2>
        <p className="sub" style={{ margin: 0 }}>Ta wersja nie ma podłączonego serwera. Dane są tylko na tym urządzeniu — kopią jest eksport.</p>
      </div>
    )
  }

  const logout = async () => {
    if (pending && !confirm(`${pending} zmian nie jest jeszcze na serwerze. Zostaną na tym urządzeniu i wyślą się po ponownym zalogowaniu. Wylogować?`)) return
    await signOut()
    await forgetOwnerIfEmpty()
    toast({ text: 'Wylogowano. Dane zostały na tym urządzeniu.' })
  }

  if (!s.email) {
    return (
      <div className="panel stack">
        <h2 style={{ margin: 0 }}>Konto i synchronizacja</h2>
        <p className="sub" style={{ margin: 0 }}>
          Zaloguj się albo załóż konto, żeby mieć te same dane na telefonie i komputerze. Bez konta aplikacja działa normalnie, tylko na tym urządzeniu.
        </p>
        <a className="btn primary" href="#/konto">Zaloguj się lub załóż konto</a>
      </div>
    )
  }

  return (
    <div className="panel stack">
      <h2 style={{ margin: 0 }}>Konto i synchronizacja</h2>
      <div className="set">
        <span>{s.email}<small>{syncLabel(s, pending)}</small></span>
        <button className="btn" disabled={s.state === 'syncing'} onClick={() => void runSync()}>Synchronizuj teraz</button>
      </div>
      {s.state === 'error' && s.error && <div className="warnbox">{s.error}</div>}
      <p className="sub" style={{ margin: 0 }}>
        Zapis zawsze idzie najpierw na to urządzenie, więc brak zasięgu na siłowni niczego nie psuje — wyśle się później.
        Serwer przechowuje każdą wersję sesji; przy konflikcie dwóch urządzeń nic nie ginie.
      </p>
      <button className="btn" onClick={logout}>Wyloguj</button>
    </div>
  )
}
