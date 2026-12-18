import { describe, expect, it } from 'vitest'
import { fmtSets, parseQuick } from './logic'

const ok = (raw: string, mode: 'weight' | 'bodyweight' | 'assist' = 'weight') => {
  const q = parseQuick(raw, mode)
  expect(q.error).toBeUndefined()
  return fmtSets(q.sets!)
}

describe('szybki wpis (parytet z komórką arkusza)', () => {
  it('lista serii powt × kg w różnych zapisach', () => {
    expect(ok('10×50, 8×60')).toBe('10×50, 8×60')
    expect(ok('10x50 8x60 8 x 60')).toBe('10×50, 8×60, 8×60')
    expect(ok('10;50/7;60/8;60')).toBe('10×50, 7×60, 8×60')     // zapis z arkusza
    expect(ok('6;30/6;30/6:30')).toBe('6/6/6 × 30')              // „:” jak literówka w arkuszu
    expect(ok('8×7,5, 8×7,5')).toBe('8/8 × 7,5')                  // przecinek dziesiętny
  })
  it('wspólny ciężar i serie × powtórzenia × kg', () => {
    expect(ok('5/5/5 × 60')).toBe('5/5/5 × 60')
    expect(ok('3×5×100')).toBe('5/5/5 × 100')
  })
  it('same powtórzenia i guma', () => {
    expect(ok('15/12/10', 'bodyweight')).toBe('15/12/10 powt.')
    expect(ok('8/8/6 czerwona', 'assist')).toBe('8/8/6 · czerwona')
    expect(ok('5 5 5', 'assist')).toBe('5/5/5 powt.')
  })
  it('nie zgaduje: niejasny zapis to błąd, nie zapis', () => {
    expect(parseQuick('10x50,7x60', 'weight').error).toMatch(/Nie rozumiem/)
    expect(parseQuick('pięć', 'weight').error).toBeTruthy()
    expect(parseQuick('8x27', 'assist').error).toMatch(/opis wspomagania/)
    expect(parseQuick('', 'weight').error).toBeTruthy()
    expect(parseQuick('30x5x100', 'weight').error).toMatch(/więcej niż/)
  })
})
