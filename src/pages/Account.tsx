import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { configured, signIn, signOut } from '../remote'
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
  const [email, setEmail] = useState('')
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const toast = useToast()

  if (!configured) {
    return (
      <div className="panel stack">
        <h2 style={{ margin: 0 }}>Konto i synchronizacja</h2>
        <p className="sub" style={{ margin: 0 }}>Ta wersja nie ma podłączonego serwera. Dane są tylko na tym urządzeniu — kopią jest eksport.</p>
      </div>
    )
  }

  const login = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr(null)
    try {
      await signIn(email, pass)
      setPass('')
    } catch (x) {
      setErr((x as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const logout = async () => {
    if (pending && !confirm(`${pending} zmian nie jest jeszcze na serwerze. Zostaną na tym urządzeniu i wyślą się po ponownym zalogowaniu. Wylogować?`)) return
    await signOut()
    await forgetOwnerIfEmpty()
    toast({ text: 'Wylogowano. Dane zostały na tym urządzeniu.' })
  }

  if (!s.email) {
    return (
      <form className="panel stack" onSubmit={login}>
        <h2 style={{ margin: 0 }}>Konto i synchronizacja</h2>
        <p className="sub" style={{ margin: 0 }}>
          Zaloguj się, żeby mieć te same dane na telefonie i komputerze. Bez konta aplikacja działa normalnie, tylko na tym urządzeniu.
        </p>
        <label className="lbl">E-mail
          <input className="field" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="lbl">Hasło
          <input className="field" type="password" autoComplete="current-password" required value={pass} onChange={(e) => setPass(e.target.value)} />
        </label>
        {err && <div className="warnbox">{err}</div>}
        <button className="btn primary" disabled={busy}>{busy ? 'Loguję…' : 'Zaloguj'}</button>
        <small className="sub">Konta zakłada właściciel aplikacji — nie ma samodzielnej rejestracji.</small>
      </form>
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
