import { beforeEach, describe, expect, it } from 'vitest'
import { mustLogIn, storedEmail } from './syncEngine'
import { db, useDatabase } from './db'
import * as data from './data'
import { localDataBeforeLogin } from './sync'


describe('logowanie przed użyciem (T7)', () => {
  it('bez serwera aplikacja działa bez konta; z serwerem bez konta tylko logowanie', () => {
    expect(mustLogIn({ state: 'off', email: null })).toBe(false)
    expect(mustLogIn({ state: 'loggedOut', email: null })).toBe(true)
    expect(mustLogIn({ state: 'offline', email: 'a@b.pl' })).toBe(false)
  })
  it('konto zapisane na urządzeniu wystarcza bez sieci, także z wygasłym tokenem', () => {
    const expired = JSON.stringify({ access_token: 'x', refresh_token: 'r', expires_at: 1, user: { email: 'a@b.pl' } })
    expect(storedEmail(expired)).toBe('a@b.pl')
    expect(storedEmail(JSON.stringify({ user: { email: 'a@b.pl' } }))).toBeNull()   // bez refresh tokenu nie ma konta
    expect(storedEmail('{zepsute')).toBeNull()
    expect(storedEmail(null)).toBeNull()
  })
})

describe('dane lokalne przed pierwszym logowaniem (T7)', () => {
  beforeEach(async () => {
    useDatabase(`gate-${Math.random()}`)
  })
  it('liczy sesje bez usuniętych i rozpoznaje dane przypisane wcześniej do konta', async () => {
    const plan = await data.savePlan('FBW', [data.newDay('Dzień A')])
    const a = await data.startSession(plan, plan.days[0].id)
    const b = await data.startSession(plan, plan.days[0].id)
    await data.deleteSession(a.id)
    expect(await localDataBeforeLogin()).toEqual({ sessions: 1, foreign: false })
    await db.settings.put({ key: 'sync:user', value: 'u1' })
    expect((await localDataBeforeLogin()).foreign).toBe(true)
    expect(b.id).toBeTruthy()
  })
})
