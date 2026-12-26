import { describe, expect, it } from 'vitest'
import type { Entry, Session } from './db'
import { maxBase, maxPlan } from './onerm'

const DAY = 86_400_000
const NOW = Date.parse('2026-12-26T12:00:00Z')

function row(daysAgo: number | null, sets: [number, number][], mode: 'sets' | 'text' = 'sets') {
  const at = daysAgo === null ? null : new Date(NOW - daysAgo * DAY).toISOString()
  const session = { id: `s${daysAgo}`, startedAt: at, sortKey: at ? Date.parse(at) : 0 } as Session
  const entry = { id: `e${daysAgo}`, mode, sets: sets.map(([reps, kg]) => ({ reps, kg })) } as unknown as Entry
  return { entry, session }
}

describe('baza 1RM z historii (T19)', () => {
  it('najlepsza seria z 3 ostatnich sesji, wzór Epleya', () => {
    const b = maxBase([row(3, [[5, 110], [4, 110]]), row(10, [[5, 107]]), row(17, [[3, 105]]), row(200, [[1, 140]])], NOW)!
    expect([b.reps, b.kg, b.value, b.ageDays]).toEqual([5, 110, 128.3, 3])   // 110 × (1 + 5/30); stary rekord poza oknem
  })
  it('serie powyżej 10 powt. tylko, gdy nie ma innych', () => {
    expect(maxBase([row(1, [[15, 80], [8, 80]])], NOW)!.reps).toBe(8)
    expect(maxBase([row(1, [[15, 80]])], NOW)!.reps).toBe(15)
  })
  it('bez kilogramów albo tylko tekstem: brak bazy; nieznana data = wiek nieznany', () => {
    expect(maxBase([row(1, [[10, 0]]), row(2, [[5, 100]], 'text')], NOW)).toBeNull()
    expect(maxBase([row(null, [[5, 100]])], NOW)!.ageDays).toBeNull()
  })
})

describe('rozpiska dojścia (T19)', () => {
  it('rozgrzewka 50–90%, próby 95 i 100%, opcjonalna 102,5%; krok 2,5 kg', () => {
    const p = maxPlan(128.3)
    expect(p.map((s) => [s.pct, s.kg, s.reps, s.kind])).toEqual([
      [50, 65, 5, 'warmup'], [65, 82.5, 3, 'warmup'], [75, 95, 2, 'warmup'], [85, 110, 1, 'warmup'], [90, 115, 1, 'warmup'],
      [95, 122.5, 1, 'attempt'], [100, 127.5, 1, 'attempt'], [102.5, 132.5, 1, 'optional'],
    ])
  })
  it('przy małych ciężarach każdy krok jest cięższy od poprzedniego', () => {
    const kg = maxPlan(20).map((s) => s.kg)
    for (let i = 1; i < kg.length; i++) expect(kg[i]).toBeGreaterThan(kg[i - 1])
  })
})
