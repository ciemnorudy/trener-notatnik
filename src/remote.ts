import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { ContractExerciseDoc, ContractMeasurementDoc, ContractPhaseDoc, ContractProgram, ContractSession } from './contract'
import type { Pulled, Remote } from './sync'
import { identity } from './data'

/**
 * Połączenie z Supabase. Adres i klucz publiczny (anon) wchodzą przy budowaniu:
 * VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY. Klucz anon jest z założenia jawny —
 * dostęp do danych chroni logowanie + RLS (supabase/schema.sql).
 */

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const configured = !!(URL && KEY)

let client: SupabaseClient | null = null
export function supabase(): SupabaseClient | null {
  if (!configured) return null
  client ??= createClient(URL!, KEY!, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'trener-auth' } })
  return client
}

const PAGE = 500
const DUP = '23505'

async function pages<T>(fetch: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await fetch(from, from + PAGE - 1)
    if (error) throw toError(error)
    out.push(...(data ?? []))
    if (!data || data.length < PAGE) return out
  }
}

function toError(e: unknown): Error {
  const m = (e as { message?: string })?.message ?? String(e)
  return new Error(/fetch|network/i.test(m) ? 'Brak połączenia z serwerem' : m)
}

type Table = 'session_revisions' | 'program_revisions' | 'exercise_revisions' | 'measurement_revisions' | 'phase_revisions'

/** Wstawia rewizje; duplikat (id, rev) = konflikt. Najpierw paczką, przy duplikacie pojedynczo. */
async function insertAll<D extends { id: string; rev: number; device_id?: string }>(sb: SupabaseClient, table: Table, docs: D[], key: (d: D) => string) {
  if (!docs.length) return []
  const dev = (await identity()).deviceId
  const row = (d: D) => ({ id: d.id, rev: d.rev, device_id: d.device_id ?? dev, doc: d })
  const { error } = await sb.from(table).insert(docs.map(row))
  if (!error) return []
  if ((error as { code?: string }).code !== DUP) throw toError(error)
  const conflicts: string[] = []
  for (const d of docs) {
    const r = await sb.from(table).insert(row(d))
    if (r.error) {
      if ((r.error as { code?: string }).code === DUP) conflicts.push(key(d))
      else throw toError(r.error)
    }
  }
  return conflicts
}

export function supabaseRemote(): Remote | null {
  const sb = supabase()
  if (!sb) return null
  return {
    async userId() {
      const { data } = await sb.auth.getSession()
      return data.session?.user.id ?? null
    },
    insertSessions: (docs: ContractSession[]) => insertAll(sb, 'session_revisions', docs, (d) => d.id),
    async latestSession(id) {
      const { data, error } = await sb.from('session_revisions').select('doc').eq('id', id).order('rev', { ascending: false }).limit(1)
      if (error) throw toError(error)
      return (data?.[0]?.doc as ContractSession | undefined) ?? null
    },
    pullSessions: (since) =>
      pages<Pulled<ContractSession>>((a, b) => {
        let q = sb.from('session_latest').select('doc, received_at').order('received_at').order('id').range(a, b)
        if (since) q = q.gt('received_at', since)
        return q
      }),
    insertExercises: (docs: ContractExerciseDoc[]) => insertAll(sb, 'exercise_revisions', docs, (d) => d.id),
    async latestExercise(id) {
      const { data, error } = await sb.from('exercise_revisions').select('doc').eq('id', id).order('rev', { ascending: false }).limit(1)
      if (error) throw toError(error)
      return (data?.[0]?.doc as ContractExerciseDoc | undefined) ?? null
    },
    pullExercises: (since) =>
      pages<Pulled<ContractExerciseDoc>>((a, b) => {
        let q = sb.from('exercise_latest').select('doc, received_at').order('received_at').order('id').range(a, b)
        if (since) q = q.gt('received_at', since)
        return q
      }),
    insertMeasurements: (docs: ContractMeasurementDoc[]) => insertAll(sb, 'measurement_revisions', docs, (d) => d.id),
    async latestMeasurement(id) {
      const { data, error } = await sb.from('measurement_revisions').select('doc').eq('id', id).order('rev', { ascending: false }).limit(1)
      if (error) throw toError(error)
      return (data?.[0]?.doc as ContractMeasurementDoc | undefined) ?? null
    },
    pullMeasurements: (since) =>
      pages<Pulled<ContractMeasurementDoc>>((a, b) => {
        let q = sb.from('measurement_latest').select('doc, received_at').order('received_at').order('id').range(a, b)
        if (since) q = q.gt('received_at', since)
        return q
      }),
    async phaseRevisions(id) {
      const { data, error } = await sb.from('phase_revisions').select('doc').eq('id', id).order('rev')
      if (error) throw toError(error)
      return (data ?? []).map((r) => r.doc as ContractPhaseDoc)
    },
    insertPhases: (docs: ContractPhaseDoc[]) => insertAll(sb, 'phase_revisions', docs, (d) => d.id),
    async latestPhase(id) {
      const { data, error } = await sb.from('phase_revisions').select('doc').eq('id', id).order('rev', { ascending: false }).limit(1)
      if (error) throw toError(error)
      return (data?.[0]?.doc as ContractPhaseDoc | undefined) ?? null
    },
    pullPhases: (since) =>
      pages<Pulled<ContractPhaseDoc>>((a, b) => {
        let q = sb.from('phase_latest').select('doc, received_at').order('received_at').order('id').range(a, b)
        if (since) q = q.gt('received_at', since)
        return q
      }),
    insertPrograms: (docs: ContractProgram[]) => insertAll(sb, 'program_revisions', docs, (d) => `${d.id}#${d.rev}`),
    async programRevisions(id) {
      const { data, error } = await sb.from('program_revisions').select('doc').eq('id', id)
      if (error) throw toError(error)
      return (data ?? []).map((r) => r.doc as ContractProgram)
    },
    pullPrograms: (since) =>
      pages<Pulled<ContractProgram>>((a, b) => {
        let q = sb.from('program_revisions').select('doc, received_at').order('received_at').order('rev').range(a, b)
        if (since) q = q.gt('received_at', since)
        return q
      }),
  }
}

export async function signIn(email: string, password: string) {
  const sb = supabase()
  if (!sb) throw new Error('Synchronizacja nie jest skonfigurowana')
  const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password })
  if (error) {
    if (error.message === 'Invalid login credentials') throw new Error('Zły e-mail albo hasło')
    if (/fetch|network/i.test(error.message)) throw new Error('Brak połączenia — zaloguj się, gdy będzie sieć')
    throw new Error(error.message)
  }
}

/** Zakładanie konta: serwer przyjmuje tylko z ważnym kodem zaproszenia (trigger w supabase/schema.sql). */
export async function signUp(email: string, password: string, invite: string) {
  const sb = supabase()
  if (!sb) throw new Error('Synchronizacja nie jest skonfigurowana')
  const { data, error } = await sb.auth.signUp({ email: email.trim(), password, options: { data: { invite: invite.trim().toUpperCase() } } })
  if (error) {
    if (/database error saving new user/i.test(error.message)) throw new Error('Nieprawidłowy albo wykorzystany kod zaproszenia')
    if (/already registered|already exists/i.test(error.message)) throw new Error('To konto już istnieje — zaloguj się')
    if (/password/i.test(error.message)) throw new Error('Hasło jest za słabe — użyj co najmniej 8 znaków')
    if (/rate limit/i.test(error.message)) throw new Error('Za dużo prób — spróbuj za kilka minut')
    throw new Error(error.message)
  }
  // istniejący e-mail: Supabase zwraca użytkownika bez tożsamości i bez sesji
  if (!data.session) throw new Error('To konto już istnieje — zaloguj się')
}

export async function signOut() {
  await supabase()?.auth.signOut()
}
