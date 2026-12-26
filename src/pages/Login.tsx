import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { localDataBeforeLogin } from '../sync'
import { configured, signIn, signUp } from '../remote'
import { useSyncState } from '../syncEngine'
import { go } from '../ui'

/** Ekran konta: logowanie albo założenie konta z kodem zaproszenia. Z serwerem konto jest wymagane (T7). */
export default function Login() {
  const s = useSyncState()
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [email, setEmail] = useState('')
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [invite, setInvite] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const local = useLiveQuery(() => localDataBeforeLogin(), [], null)

  if (!configured) {
    return (
      <div className="auth">
        <h1>Konto</h1>
        <p className="sub">Ta wersja nie ma podłączonego serwera. Dane są tylko na tym urządzeniu.</p>
        <a className="btn" href="#/">Wróć</a>
      </div>
    )
  }

  if (s.email) {
    return (
      <div className="auth">
        <h1>Jesteś zalogowany</h1>
        <p className="sub">{s.email} · dane synchronizują się między urządzeniami.</p>
        <a className="btn primary block" href="#/">Do treningu</a>
        <a className="btn ghost block" href="#/ustawienia">Konto w Ustawieniach</a>
      </div>
    )
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr(null)
    if (mode === 'signup') {
      if (pass.length < 8) return setErr('Hasło musi mieć co najmniej 8 znaków')
      if (pass !== pass2) return setErr('Hasła się różnią')
      if (!invite.trim()) return setErr('Wpisz kod zaproszenia')
    }
    setBusy(true)
    try {
      if (mode === 'login') await signIn(email, pass)
      else await signUp(email, pass, invite)
      setPass(''); setPass2('')
      go('/')
    } catch (x) {
      setErr((x as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const switchTo = (m: 'login' | 'signup') => { setMode(m); setErr(null) }
  const signup = mode === 'signup'

  return (
    <form className="auth" onSubmit={submit} noValidate={false}>
      <h1>{signup ? 'Nowe konto' : 'Zaloguj się'}</h1>
      <p className="sub">
        Konto trzyma Twoje treningi na serwerze, więc te same dane masz na telefonie i komputerze.
        Pierwsze logowanie wymaga internetu. Potem aplikacja działa także bez sieci.
      </p>
      {local && local.sessions > 0 && (
        <div className="callout" role="note">
          {local.foreign
            ? `Sesje na tym urządzeniu (${local.sessions}) należą do konta, na które logowano się tu wcześniej. Zaloguj się tamtym kontem — inne konto ich nie wyśle.`
            : `Sesje zapisane na tym urządzeniu (${local.sessions}) po zalogowaniu dołączą do Twojego konta i wyślą się na serwer.`}
        </div>
      )}

      <div className="seg" role="tablist">
        <button type="button" role="tab" aria-selected={!signup} className={!signup ? 'on' : ''} onClick={() => switchTo('login')}>Mam konto</button>
        <button type="button" role="tab" aria-selected={signup} className={signup ? 'on' : ''} onClick={() => switchTo('signup')}>Nowe konto</button>
      </div>

      <label className="lbl">E-mail
        <input className="field" type="email" inputMode="email" autoComplete={signup ? 'email' : 'username'} autoCapitalize="none"
          required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="lbl"><span>Hasło{signup && <small> · co najmniej 8 znaków</small>}</span>
        <input className="field" type={show ? 'text' : 'password'} autoComplete={signup ? 'new-password' : 'current-password'}
          required minLength={signup ? 8 : undefined} value={pass} onChange={(e) => setPass(e.target.value)} />
      </label>
      {signup && (
        <>
          <label className="lbl">Powtórz hasło
            <input className="field" type={show ? 'text' : 'password'} autoComplete="new-password" required value={pass2} onChange={(e) => setPass2(e.target.value)} />
          </label>
          <label className="lbl"><span>Kod zaproszenia<small> · dostajesz go od właściciela aplikacji</small></span>
            <input className="field code" autoComplete="off" autoCapitalize="characters" spellCheck={false} required
              value={invite} onChange={(e) => setInvite(e.target.value.toUpperCase())} />
          </label>
        </>
      )}
      <label className="check">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Pokaż hasło
      </label>

      {err && <div className="warnbox" role="alert">{err}</div>}
      <button className="btn primary block" disabled={busy}>
        {busy ? (signup ? 'Zakładam…' : 'Loguję…') : signup ? 'Załóż konto' : 'Zaloguj'}
      </button>
      {!signup && <small className="sub">Nie pamiętasz hasła? Napisz do właściciela aplikacji — ustawi nowe.</small>}
    </form>
  )
}
