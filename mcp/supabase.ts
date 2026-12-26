import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ContractExerciseDoc, ContractMeasurementDoc, ContractPhaseDoc, ContractProgram, ContractSession } from '../src/contract'
import { Conflict, type Store } from './store'

/**
 * Połączenie agenta z Supabase jako zalogowany użytkownik (RLS, A1–A2).
 * Sesja logowania w pliku w katalogu domowym (poza gitem); adres i klucz publiczny z app/.env.local albo zmiennych środowiska.
 */

export const AUTH_FILE = process.env.TRENER_MCP_AUTH ?? join(homedir(), '.trener', 'mcp-auth.json')

function env(): { url: string; key: string } {
  let url = process.env.VITE_SUPABASE_URL
  let key = process.env.VITE_SUPABASE_ANON_KEY
  const file = fileURLToPath(new URL('../../.env.local', import.meta.url))   // z mcp/dist/ do app/
  if ((!url || !key) && existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*(VITE_SUPABASE_URL|VITE_SUPABASE_ANON_KEY)\s*=\s*(.+?)\s*$/)
      if (m?.[1] === 'VITE_SUPABASE_URL') url ??= m[2]
      if (m?.[1] === 'VITE_SUPABASE_ANON_KEY') key ??= m[2]
    }
  }
  if (!url || !key) throw new Error('Brak VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY (app/.env.local albo zmienne środowiska).')
  return { url, key }
}

const fileStorage = {
  read(): Record<string, string> {
    try { return JSON.parse(readFileSync(AUTH_FILE, 'utf8')) } catch { return {} }
  },
  write(v: Record<string, string>) {
    mkdirSync(join(AUTH_FILE, '..'), { recursive: true })
    writeFileSync(AUTH_FILE, JSON.stringify(v), { mode: 0o600 })
    try { chmodSync(AUTH_FILE, 0o600) } catch { /* Windows: uprawnienia z katalogu domowego */ }
  },
  getItem(k: string) { return this.read()[k] ?? null },
  setItem(k: string, v: string) { this.write({ ...this.read(), [k]: v }) },
  removeItem(k: string) { const all = this.read(); delete all[k]; this.write(all) },
}

export function client(): SupabaseClient {
  const { url, key } = env()
  return createClient(url, key, {
    auth: { storage: fileStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'trener-auth' },
  })
}

const PAGE = 500
async function all<T>(sb: SupabaseClient, table: string, cols = 'doc'): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb.from(table).select(cols).order('id').range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < PAGE) return out
  }
}

const NOT_LOGGED = 'Agent nie jest zalogowany. Uruchom w app/: npm run mcp:login'

export function supabaseStore(sb = client()): Store {
  const ensure = async () => {
    const { data } = await sb.auth.getSession()
    if (!data.session) throw new Error(NOT_LOGGED)
    return data.session
  }
  const docs = async <T>(table: string) => { await ensure(); return (await all<{ doc: T }>(sb, table)).map((r) => r.doc) }
  const insert = async (table: string, doc: { id: string; rev: number; device_id: string }) => {
    await ensure()
    const { error } = await sb.from(table).insert({ id: doc.id, rev: doc.rev, device_id: doc.device_id, doc })
    if (error?.code === '23505') throw new Conflict('Ktoś zmienił to w międzyczasie (ta rewizja już jest). Przygotuj zmianę jeszcze raz.')
    if (error) throw new Error(error.message)
  }
  return {
    async who() {
      const s = await ensure()
      return { userId: s.user.id, email: s.user.email ?? null }
    },
    sessions: () => docs<ContractSession>('session_latest'),
    programs: () => docs<ContractProgram>('program_revisions'),
    exercises: () => docs<ContractExerciseDoc>('exercise_latest'),
    measurements: () => docs<ContractMeasurementDoc>('measurement_latest'),
    phases: () => docs<ContractPhaseDoc>('phase_latest'),
    async phaseRevisions(id) {
      await ensure()
      const { data, error } = await sb.from('phase_revisions').select('doc, received_at').eq('id', id).order('rev')
      if (error) throw new Error(error.message)
      return (data ?? []) as { doc: ContractPhaseDoc; received_at: string }[]
    },
    insertMeasurement: (doc) => insert('measurement_revisions', doc),
    insertPhase: (doc) => insert('phase_revisions', doc),
  }
}
