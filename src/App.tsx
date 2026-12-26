import { useEffect } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import * as data from './data'
import { useRoute, useTheme } from './ui'
import Start from './pages/Start'
import SessionView from './pages/SessionView'
import EntryView from './pages/EntryView'
import History from './pages/History'
import ExerciseHistory from './pages/ExerciseHistory'
import Body from './pages/Body'
import Phases from './pages/Phases'
import Plans from './pages/Plans'
import PlanEdit from './pages/PlanEdit'
import Exercises from './pages/Exercises'
import Inbox from './pages/Inbox'
import Settings from './pages/Settings'
import Login from './pages/Login'
import Setup from './pages/Setup'
import PlanReady from './pages/PlanReady'
import AfterSession from './pages/AfterSession'
import BodyStart from './pages/BodyStart'
import { mustLogIn, useSyncEngine, useSyncState } from './syncEngine'
import { syncLabel } from './pages/Account'

const NAV = [
  { path: '', label: 'Trening', ico: '●' },
  { path: 'historia', label: 'Historia', ico: '☰' },
  { path: 'plan', label: 'Plan', ico: '✎' },
  { path: 'cialo', label: 'Ciało', ico: '◔' },
  { path: 'uwaga', label: 'Uwaga', full: 'Wymaga uwagi', ico: '!' },
  { path: 'ustawienia', label: 'Ustawienia', ico: '⚙' },
]

export default function App() {
  useTheme()
  const route = useRoute()
  const inboxCount = useLiveQuery(async () => (await data.inbox()).length + (await data.measurementInbox()).length, [], 0)
  const pending = useSyncEngine()
  const sync = useSyncState()
  // buglog #1: w trakcie sesji ekran startowy jest niedostępny — „Trening” to bieżąca sesja
  const open = useLiveQuery(async () => (await data.openSession()) ?? null, [])   // undefined = jeszcze się wczytuje
  // P8: sesja zamyka się sama po AUTO_CLOSE_H h bez wpisu — sprawdzane przy starcie, powrocie do aplikacji i co 5 min
  useEffect(() => {
    const check = () => { if (document.visibilityState === 'visible') data.closeOpenSessions().catch(() => {}) }
    check()
    const t = window.setInterval(check, 5 * 60_000)
    document.addEventListener('visibilitychange', check)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', check) }
  }, [])
  // T7: z serwerem — wszystko dopiero po zalogowaniu; konto zapisane na urządzeniu wystarcza bez sieci
  if (mustLogIn(sync)) return <main className="gate"><Login /></main>

  const top = (route[0] ?? '').split('?')[0]
  const section = top === 's' || top === 'konfiguracja' ? '' : top

  let page
  if (top === 'konfiguracja') page = <Setup key={route.slice(1).join('/')} step={Number(route[1]) || 2} day={Number(route[2]) || 0} />
  else if (top === 's' && route[1] && route[2] === 'po') page = <AfterSession id={route[1]} />
  else if (top === 's' && route[1] && route[2] === 'e' && route[3]) page = <EntryView sessionId={route[1]} entryId={route[3]} />
  else if (top === 's' && route[1]) page = <SessionView id={route[1]} />
  else if (top === 'historia' && route[1] === 'c' && route[2]) page = <ExerciseHistory key={route[2]} id={decodeURIComponent(route[2])} />
  else if (top === 'historia') page = <History />
  else if (top === 'cialo' && route[1] === 'fazy') page = <Phases key={route[2] ?? ''} id={route[2]} step={Number(route[3]) || 1} />
  else if (top === 'cialo' && route[1] === 'start') page = <BodyStart step={Number(route[2]) || 1} />
  else if (top === 'cialo') page = <Body key={route[1] ?? ''} id={route[1]} />
  else if (top === 'plan' && route[1] === 'cwiczenia') page = <Exercises key={route[2] ?? ''} id={route[2] ? decodeURIComponent(route[2]) : undefined} />
  else if (top === 'plan' && route[1] && route[2] === 'gotowe') page = <PlanReady key={route[1]} id={route[1]} fromSetup={route[3] === 'start'} />
  else if (top === 'plan' && route[1]) page = <PlanEdit key={route[1]} id={route[1]} />
  else if (top === 'plan') page = <Plans />
  else if (top === 'uwaga') page = <Inbox />
  else if (top === 'ustawienia') page = <Settings />
  else if (top === 'konto') page = <Login />
  else if (open === undefined) page = null
  else if (open) page = <SessionView key={open.id} id={open.id} />
  else page = <Start />

  return (
    <div className="shell">
      <nav className="side" aria-label="Nawigacja">
        <div className="logo">Trener</div>
        {NAV.map((n) => (
          <a key={n.path} href={`#/${n.path}`} className={section === n.path ? 'on' : ''}>
            {n.full ?? n.label}
            {n.path === 'uwaga' && inboxCount > 0 && <span className="badge">{inboxCount}</span>}
          </a>
        ))}
        <a className="foot" href={sync.state === 'loggedOut' ? '#/konto' : '#/ustawienia'}>{syncLabel(sync, pending)}</a>
      </nav>
      <main>{page}</main>
      <nav className="tabbar" aria-label="Nawigacja">
        {NAV.map((n) => (
          <a key={n.path} href={`#/${n.path}`} className={section === n.path ? 'on' : ''}>
            <span className="ico" aria-hidden>{n.ico}</span>
            {n.label}
            {n.path === 'uwaga' && inboxCount > 0 && <span className="badge">{inboxCount}</span>}
          </a>
        ))}
      </nav>
    </div>
  )
}
