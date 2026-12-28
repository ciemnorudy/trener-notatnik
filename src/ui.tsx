import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './db'

// ---------- routing (hash) ----------

export function useRoute(): string[] {
  const [hash, setHash] = useState(location.hash || '#/')
  useEffect(() => {
    const f = () => setHash(location.hash || '#/')
    addEventListener('hashchange', f)
    return () => removeEventListener('hashchange', f)
  }, [])
  return hash.replace(/^#\/?/, '').split('/').filter(Boolean)
}

export function go(path: string) {
  location.hash = path
  window.scrollTo(0, 0)
}

// ---------- ustawienia (reaktywne) ----------

export function useSetting<T>(key: string, fallback: T): [T, (v: T) => void] {
  const row = useLiveQuery(() => db.settings.get(key), [key])
  const value = row === undefined ? fallback : (row.value as T)
  const set = useCallback((v: T) => void db.settings.put({ key, value: v }), [key])
  return [value, set]
}

export function useTheme() {
  const [theme] = useSetting<'system' | 'light' | 'dark'>('theme', 'system')
  useEffect(() => {
    const el = document.documentElement
    if (theme === 'system') el.removeAttribute('data-theme')
    else el.setAttribute('data-theme', theme)
  }, [theme])
}

/** Ekran nie gaśnie, gdy aktywne (sesja otwarta) i włączone w ustawieniach. */
export function useWakeLock(active: boolean) {
  const [enabled] = useSetting('wakeLock', true)
  useEffect(() => {
    if (!active || !enabled || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let cancelled = false
    const acquire = async () => {
      try {
        lock = await navigator.wakeLock.request('screen')
      } catch {
        /* np. bateria oszczędna — bez komunikatu */
      }
      if (cancelled) lock?.release()
    }
    const onVis = () => document.visibilityState === 'visible' && acquire()
    acquire()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVis)
      lock?.release()
    }
  }, [active, enabled])
}

// ---------- toast z „Cofnij” ----------

interface ToastMsg { text: string; undo?: () => void }
const ToastCtx = createContext<(m: ToastMsg) => void>(() => {})

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<ToastMsg | null>(null)
  const timer = useRef<number>(0)
  const show = useCallback((m: ToastMsg) => {
    setMsg(m)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMsg(null), 6000)
  }, [])
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && (
        <div className="toast" role="status">
          <span>{msg.text}</span>
          {msg.undo && (
            <button onClick={() => { msg.undo!(); setMsg(null) }}>Cofnij</button>
          )}
        </div>
      )}
    </ToastCtx.Provider>
  )
}

export const useToast = () => useContext(ToastCtx)

export function download(name: string, content: string, type: string) {
  const blob = new Blob([content], { type })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

// ---------- panel od dołu ekranu (podgląd sesji, menu serii, wpis liczb) ----------

export function BottomSheet({ title, aside, onClose, children }: { title: ReactNode; aside?: ReactNode; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [onClose])
  // fokus do panelu przy otwarciu (czytnik ekranu zaczyna od tytułu), po zamknięciu wraca tam, skąd go otwarto
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    if (!box.current?.contains(document.activeElement)) box.current?.focus()   // pole z autoFocus w środku zostaje z fokusem
    return () => before?.focus?.()
  }, [])
  return (
    <div className="bs-wrap" onClick={onClose}>
      <div ref={box} tabIndex={-1} className="bs" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()}>
        <div className="bs-grab" aria-hidden />
        <div className="row bs-head"><h3 id={titleId} style={{ margin: 0 }}>{title}</h3>{aside && <span className="sub">{aside}</span>}</div>
        {children}
      </div>
    </div>
  )
}
