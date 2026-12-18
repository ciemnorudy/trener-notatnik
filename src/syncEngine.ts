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

let st: SyncState = { state: configured ? 'loggedOut' : 'off', email: null, error: null, last: null, lastResult: null }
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
    sb.auth.getSession().then(({ data }) => set({ email: data.session?.user.email ?? null, state: data.session ? 'idle' : 'loggedOut' }))
    const { data } = sb.auth.onAuthStateChange((_e, session) => {
      set({ email: session?.user.email ?? null, state: session ? (navigator.onLine ? 'idle' : 'offline') : 'loggedOut', error: null })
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
