import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { useDatabase } from './db'
import * as data from './data'
import { fmtSets } from './logic'

const FILE = new URL('../tools/historia.json', import.meta.url)

describe.skipIf(!existsSync(FILE))('import historii ze starego silnika (lokalny plik)', () => {
  it('wczytuje 86 sesji, plan i daje „poprzednio” dla nowej sesji', async () => {
    useDatabase('import-real')
    const dump = JSON.parse(readFileSync(FILE, 'utf-8'))
    const c = await data.importAll(dump)
    expect(c.sessions).toBe(86)
    const plan = (await data.currentPlan())!
    expect(plan.days.map((d) => d.name)).toEqual(['Dzień A', 'Dzień B'])
    expect(data.nextDayId(plan, await data.lastSession())).toBe(plan.days[0].id)   // ostatnia była B
    const s = await data.startSession(plan, plan.days[0].id)
    const entries = await data.sessionEntries(s.id)
    const dl = entries.find((e) => e.exerciseId === 'deadlift')!
    const prev = await data.previousEntry('deadlift', s.sortKey)
    expect(fmtSets(prev!.sets)).toBe('5/4/4 × 107')
    expect(entries.find((e) => e.exerciseId === 'lat_pulldown')!.variant).toBe('Czerwona guma')     // wariant zostaje
    expect(dl.sets).toEqual([])
    const again = await data.importAll(dump)                                                       // ponowny import nie dubluje
    expect(again.sessions).toBe(0)
  })
})
