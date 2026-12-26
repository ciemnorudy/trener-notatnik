import { useEffect, useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { configured, supabase, supabaseRemote } from './remote'
import { lastSync, pendingCount, syncNow, type SyncResult } from './sync'
import { openSession } from './data'

/** Stan synchronizacji widoczny w interfejsie + automatyczne uruchamianie. */

export interface SyncState {
  state: 'off' | 'loggedOut' | 'idle' | 'syncing' | 'error' | 'offline'
  email: string | null
  error: string | null
  last: string | null
  lastResult: SyncResult | null
}

/**
 * T7: konto zapisane na urządzeniu (klucz 'trener-auth' w remote.ts). Czytane bez sieci: na sali bez zasięgu
 * wygasły token nie może wylogować — supabase odda wtedy pustą sesję, choć konto dalej jest na urządzeniu.
 */
export function storedEmail(raw: string | null = typeof localStorage === 'undefined' ? null : localStorage.getItem('trener-auth')): string | null {
  try {
    const s = raw ? JSON.parse(raw) : null
    return s?.refresh_token && s?.user?.email ? String(s.user.email) : null
  } catch {
    return null
  }
}

/** T7: bez konta aplikacja pokazuje tylko logowanie (wersja bez serwera działa jak dotąd). */
export function mustLogIn(s: Pick<SyncState, 'state' | 'email'>): boolean {
  return s.state !== 'off' && !s.email
}

const saved = configured ? storedEmail() : null
let st: SyncState = { state: configured ? (saved ? 'idle' : 'loggedOut') : 'off', email: saved, error: null, last: null, lastResult: null }
const subs = new Set<() => void>()
function set(p: Partial<SyncState>) {
  st = { ...st, ...p }
  subs.forEach((f) => f())
}
export function useSyncState(): SyncState {
  return useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => st)
}

let running: Promise<void> | null = null
let again = false

/** Jedna synchronizacja naraz; prośba w trakcie = jeszcze jedna runda po zakończeniu. */
export function runSync(): Promise<void> {
  if (!st.email) return Promise.resolve()
  if (!navigator.onLine) { set({ state: 'offline' }); return Promise.resolve() }
  if (running) { again = true; return running }
  const remote = supabaseRemote()
  if (!remote) return Promise.resolve()
  set({ state: 'syncing', error: null })
  running = (async () => {
    try {
      const r = await syncNow(remote)
      set({ state: 'idle', last: await lastSync(), lastResult: r })
    } catch (e) {
      set({ state: navigator.onLine ? 'error' : 'offline', error: (e as Error).message })
    } finally {
      running = null
      if (again) { again = false; void runSync() }
    }
  })()
  return running
}

/** Montowane raz w App. */
export function useSyncEngine() {
  const pending = useLiveQuery(() => pendingCount(), [], 0)
  const inSession = useLiveQuery(async () => !!(await openSession()), [], false)
  const { email } = useSyncState()

  useEffect(() => {
    const sb = supabase()
    if (!sb) return
    lastSync().then((last) => set({ last }))
    sb.auth.getSession().then(({ data, error }) => {
      if (data.session) set({ email: data.session.user.email ?? null, state: navigator.onLine ? 'idle' : 'offline' })
      else if (error && storedEmail()) set({ state: 'offline' })   // nie udało się odświeżyć bez sieci: konto zostaje
      else set({ email: null, state: 'loggedOut' })
    })
    const { data } = sb.auth.onAuthStateChange((event, session) => {
      if (session) return set({ email: session.user.email ?? null, state: navigator.onLine ? 'idle' : 'offline', error: null })
      // pusta sesja bez wylogowania (np. INITIAL_SESSION offline z wygasłym tokenem) nie zamyka aplikacji
      if (event === 'SIGNED_OUT' || !storedEmail()) set({ email: null, state: 'loggedOut', error: null })
    })
    return () => data.subscription.unsubscribe()
  }, [])

  // po zmianach: krótko po ostatniej edycji; w trakcie sesji rzadziej (seria = wiele zapisów)
  useEffect(() => {
    if (!email || !pending) return
    const t = setTimeout(() => void runSync(), inSession ? 20000 : 2500)
    return () => clearTimeout(t)
  }, [email, pending, inSession])

  // pobieranie zmian z innych urządzeń: start, powrót do aplikacji, odzyskanie sieci, co 2 minuty
  useEffect(() => {
    if (!email) return
    void runSync()
    const onOnline = () => void runSync()
    const onOffline = () => set({ state: 'offline' })
    const onVis = () => document.visibilityState === 'visible' && void runSync()
    const iv = setInterval(() => document.visibilityState === 'visible' && void runSync(), 120000)
    addEventListener('online', onOnline)
    addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      clearInterval(iv)
      removeEventListener('online', onOnline)
      removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [email])

  return pending
}
