import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { localDataBeforeLogin } from '../sync'
import { configured, signIn, signUp } from '../remote'
import { useSyncState } from '../syncEngine'
import { go } from '../ui'
import { installKind, inviteFromHash, passwordError, repeatError } from '../setup'

const SKIP_INSTALL = 'trener.installSkip'
const standalone = () => typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true)

/** B1: krok „Zainstaluj” przed kontem — w przeglądarce telefonu. W aplikacji z ikony i na komputerze go nie ma. */
function InstallStep({ code, onSkip }: { code: string | null; onSkip: () => void }) {
  const kind = installKind(navigator.userAgent, standalone())
  const [done, setDone] = useState(false)
  const [copied, setCopied] = useState(false)
  const copy = async () => { try { await navigator.clipboard.writeText(code!); setCopied(true) } catch { /* bez schowka — kod jest na ekranie */ } }
  return (
    <div className="auth">
      <div className="sub">Przed startem · tylko w przeglądarce</div>
      <h1>Najpierw zainstaluj</h1>
      <p className="sub">Najpierw dodaj Trenera do ekranu początkowego. Konto założysz w aplikacji z ikony, wtedy działa też bez internetu.</p>
      {kind === 'inapp' ? (
        <div className="callout">Ta przeglądarka (z komunikatora) nie instaluje aplikacji. Otwórz ten link w {/iPhone|iPad/i.test(navigator.userAgent) ? 'Safari' : 'Chrome'}: menu ⋯ → „Otwórz w przeglądarce”.</div>
      ) : (
        <ol className="panel" style={{ margin: 0, paddingLeft: 34 }}>
          {kind === 'ios' ? <><li>Stuknij Udostępnij ⬆︎ na dole Safari.</li><li>Wybierz „Do ekranu początkowego”.</li></>
            : <><li>Otwórz menu przeglądarki ⋮.</li><li>Wybierz „Zainstaluj aplikację” albo „Dodaj do ekranu głównego”.</li></>}
          <li>Otwórz Trenera z ikony.</li>
        </ol>
      )}
      {code && (
        <div className="panel stack" style={{ gap: 6 }}>
          <span className="sub">Twój kod zaproszenia — wpiszesz go w aplikacji z ikony (ma osobną pamięć od przeglądarki):</span>
          <div className="row"><b className="code" style={{ fontSize: 22, letterSpacing: '.08em' }}>{code}</b>
            <button className="btn small" type="button" onClick={copy}>{copied ? 'Skopiowany' : 'Kopiuj kod'}</button></div>
        </div>
      )}
      {done ? <div className="callout">Zamknij tę kartę i otwórz Trenera z ikony na ekranie początkowym.</div>
        : <button className="btn primary block" onClick={() => setDone(true)}>Mam już ikonę</button>}
      <button className="btn ghost block" style={{ whiteSpace: 'normal' }} onClick={onSkip}>Pomiń: używaj w przeglądarce, bez trybu offline</button>
    </div>
  )
}

/** Ekran konta: logowanie albo założenie konta z kodem zaproszenia. Z serwerem konto jest wymagane (T7). */
export default function Login() {
  const s = useSyncState()
  // B2/B3: link z kodem (#/konto?kod=…) otwiera od razu „Nowe konto” z wpisanym kodem
  const [fromLink] = useState(() => inviteFromHash(location.hash))
  const [mode, setMode] = useState<'login' | 'signup'>(fromLink ? 'signup' : 'login')
  const [email, setEmail] = useState('')
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [invite, setInvite] = useState(fromLink ?? '')
  const [touched, setTouched] = useState<{ pass?: boolean; pass2?: boolean }>({})
  const [codeErr, setCodeErr] = useState<string | null>(null)
  const [skipInstall, setSkipInstall] = useState(() => { try { return localStorage.getItem(SKIP_INSTALL) === '1' } catch { return false } })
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

  const kind = installKind(navigator.userAgent, standalone())
  if (!s.email && !skipInstall && (kind === 'ios' || kind === 'android' || kind === 'inapp')) {
    return <InstallStep code={fromLink} onSkip={() => { try { localStorage.setItem(SKIP_INSTALL, '1') } catch { /* tryb prywatny */ } setSkipInstall(true) }} />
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
    setCodeErr(null)
    if (mode === 'signup') {
      setTouched({ pass: true, pass2: true })
      if (pass.length < 8 || pass !== pass2) return
      if (!invite.trim()) return setCodeErr('Wpisz kod zaproszenia z wiadomości.')
    }
    setBusy(true)
    try {
      if (mode === 'login') await signIn(email, pass)
      else await signUp(email, pass, invite)
      setPass(''); setPass2('')
      go('/')
    } catch (x) {
      const msg = (x as Error).message
      if (/kod zaproszenia/i.test(msg)) setCodeErr('Ten kod nie działa. Sprawdź go w wiadomości z zaproszeniem albo poproś o nowy.')
      else setErr(msg)
    } finally {
      setBusy(false)
    }
  }

  const switchTo = (m: 'login' | 'signup') => { setMode(m); setErr(null); setCodeErr(null) }
  const signup = mode === 'signup'
  // B24: błędy przy polach, sprawdzane po wyjściu z pola
  const passErr = signup && touched.pass ? passwordError(pass) : null
  const pass2Err = signup && touched.pass2 ? repeatError(pass, pass2) : null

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
          required minLength={signup ? 8 : undefined} value={pass} onChange={(e) => setPass(e.target.value)}
          onBlur={() => setTouched({ ...touched, pass: true })} aria-invalid={!!passErr} />
        {passErr && <span className="fielderr">{passErr}</span>}
      </label>
      {signup && (
        <>
          <label className="lbl">Powtórz hasło
            <input className="field" type={show ? 'text' : 'password'} autoComplete="new-password" required value={pass2} onChange={(e) => setPass2(e.target.value)}
              onBlur={() => setTouched({ ...touched, pass2: true })} aria-invalid={!!pass2Err} />
            {pass2Err && <span className="fielderr">{pass2Err}</span>}
          </label>
          <label className="lbl"><span>Kod zaproszenia<small> · {fromLink && invite === fromLink ? 'z zaproszenia ✓' : 'dostajesz go od właściciela aplikacji'}</small></span>
            <input className="field code" autoComplete="off" autoCapitalize="characters" spellCheck={false} required aria-invalid={!!codeErr}
              value={invite} onChange={(e) => { setInvite(e.target.value.toUpperCase()); setCodeErr(null) }} />
            {codeErr && <span className="fielderr" role="alert">{codeErr}</span>}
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
