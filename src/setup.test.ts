import { beforeEach, describe, expect, it } from 'vitest'
import { db, useDatabase, type Entry, type Exercise } from './db'
import * as data from './data'
import { needsKg, watermark, withTodayKg } from './logic'
import {
  applyDiffs, cleanReps, daysError, draftItems, foldName, signupFromHash, installKind, newDraft, passwordError, phaseStatusFor,
  importSummary, planGaps, repeatError, seriesWord, sessionPlanDiff, similarExercise, starterMatches,
} from './setup'

let n = 0
beforeEach(() => { useDatabase(`setup${n++}`) })

const ex = (id: string, name: string, aliases: string[] = []): Exercise => ({ id, name, aliases, createdAt: '', updatedAt: '' })

describe('nazwy ćwiczeń (B7)', () => {
  const lib = [ex('wl', 'Wyciskanie leżąc'), ex('pd', 'Podciąganie', ['Podciąganie nachwytem']), ex('ohp', 'OHP')]
  it('łapie tę samą nazwę wpisaną inaczej', () => {
    expect(similarExercise('wyciskanie lezac', lib)?.name).toBe('Wyciskanie leżąc')
    expect(similarExercise('Wyciskanie lezać', lib)?.name).toBe('Wyciskanie leżąc')
    expect(similarExercise('Wyciskanie leząc', lib)?.name).toBe('Wyciskanie leżąc')   // jedna litera różnicy
    expect(similarExercise('Podciaganie nachwytem', lib)?.name).toBe('Podciąganie')   // przez alias
  })
  it('nie zatrzymuje identycznej nazwy ani innego ćwiczenia', () => {
    expect(similarExercise('Wyciskanie leżąc', lib)).toBeNull()
    expect(similarExercise('wyciskanie leżąc', lib)).toBeNull()       // ta sama nazwa — ensureExercise ją połączy
    expect(similarExercise('Wyciskanie skos', lib)).toBeNull()
    expect(similarExercise('OHP2', lib)).toBeNull()                    // krótkie nazwy: tylko pisownia
    expect(similarExercise('ohp', lib)).toBeNull()
  })
  it('lista startowa (D3): same nazwy, bez już posiadanych', () => {
    expect(starterMatches('wycisk', []).map((s) => s.name)).toContain('Wyciskanie sztangi leżąc')
    expect(starterMatches('wycisk', ['Wyciskanie sztangi lezac']).map((s) => s.name)).not.toContain('Wyciskanie sztangi leżąc')
    expect(starterMatches('podciąg', []).find((s) => s.name === 'Podciąganie z gumą')?.mode).toBe('assist')
    expect(starterMatches('p', [])).toEqual([])
    expect(foldName('  Łydki  ')).toBe('lydki')
  })
})

describe('kreator planu', () => {
  it('waliduje nazwy treningów', () => {
    expect(daysError([{ name: 'A', items: [] }, { name: 'a', items: [] }])).toMatch(/różnić/)
    expect(daysError([{ name: ' ', items: [] }])).toMatch(/nazwy/)
    expect(daysError([])).toMatch(/co najmniej/)
    expect(daysError(newDraft().days)).toBeNull()
  })
  it('zamienia wiersze na pozycje planu', () => {
    expect(cleanReps('8-10')).toBe('8–10')
    expect(cleanReps(' 12 ')).toBe('12')
    expect(cleanReps('')).toBeNull()
    const items = draftItems([
      { name: 'Przysiad', mode: 'weight', sets: '3', reps: '6-8', load: '60' },
      { name: 'Pompki', mode: 'bodyweight', sets: '', reps: '', load: '10' },
    ], (nm) => nm.toLowerCase())
    expect(items).toEqual([
      { exerciseId: 'przysiad', sets: 3, reps: '6–8', load: '60' },
      { exerciseId: 'pompki', sets: null, reps: null, load: null },
    ])
    expect(planGaps([{ id: 'd', name: 'A', items }])).toEqual([{ day: 'A', exerciseId: 'pompki' }])
  })
  it('finishSetup: ćwiczenia dopiero przy zapisie, z wybranym sposobem zapisu; plan aktywny', async () => {
    await data.ensureExercise('Podciąganie')                         // było w bibliotece jako kg × powt.
    const d = newDraft()
    d.name = 'FBW'
    d.days[0].items = [
      { name: 'Przysiad', mode: 'weight', sets: '3', reps: '6–8', load: '60' },
      { name: 'podciąganie', mode: 'assist', sets: '3', reps: '8', load: 'czerwona' },
    ]
    d.days[1].items = [{ name: 'Przysiad', mode: 'weight', sets: '3', reps: '8–10', load: '' }]
    const plan = await data.finishSetup(d)
    expect(plan.status).toBe('active')
    expect(plan.days.map((x) => x.name)).toEqual(['A', 'B'])
    const lib = await data.exerciseList()
    expect(lib.map((e) => e.name).sort()).toEqual(['Podciąganie', 'Przysiad'])
    expect(lib.find((e) => e.name === 'Podciąganie')?.mode).toBe('assist')
    expect(plan.days[0].items[0].exerciseId).toBe(plan.days[1].items[0].exerciseId)
    expect((await db.changes.toArray()).some((c) => c.entity === 'exercise')).toBe(true)   // zmiana trybu ze śladem
  })
})

describe('kratka bez kg (B12)', () => {
  it('bez ciężaru w planie i historii kratka wymaga wpisu', () => {
    const wm = watermark('weight', { sets: 3, reps: '6' }, null, 0)
    expect(wm).toEqual({ reps: 6, kg: null })
    expect(needsKg('weight', wm)).toBe(true)
    expect(needsKg('bodyweight', wm)).toBe(false)
    expect(needsKg('weight', { reps: 6, kg: 60 })).toBe(false)
  })
  it('kolejne kratki biorą ciężar z serii wpisanej dziś', () => {
    const wm = { reps: 6, kg: null }
    const today = [{ reps: 6, kg: 60 }, { reps: null, kg: null }]
    expect(withTodayKg(wm, 'weight', today, 1)).toEqual({ reps: 6, kg: 60 })
    expect(withTodayKg(wm, 'weight', [{ reps: null, kg: null }, { reps: 5, kg: 62.5 }], 0)).toEqual({ reps: 6, kg: 62.5 })
    expect(withTodayKg(wm, 'assist', today, 1)).toEqual(wm)
    expect(withTodayKg({ reps: 6, kg: 50 }, 'weight', today, 1)).toEqual({ reps: 6, kg: 50 })
  })
})

describe('po sesji: przenieść do planu? (B14)', () => {
  const entry = (exerciseId: string, extra: Partial<Entry> = {}): Entry => ({
    id: exerciseId, sessionId: 's', exerciseId, order: 0, sortKey: 0, variant: null, events: [], note: '', sets: [{ reps: 8, kg: 20 }], updatedAt: '', ...extra,
  })
  const names: Record<string, string> = { sq: 'Przysiad', fp: 'Face pull', lp: 'Prasa nożna', pu: 'Podciąganie', lat: 'Ściąganie drążka' }
  const items = [{ exerciseId: 'sq', sets: 3, reps: '6–8' }, { exerciseId: 'pu', alternatives: [{ exerciseId: 'lat' }] }]
  it('znajduje dodane ćwiczenia i zamiany, pomija alternatywy i puste', () => {
    const d = sessionPlanDiff([
      entry('sq', { sets: [{ reps: 8, kg: 20 }, { reps: 8, kg: 20 }, { reps: 7, kg: 20 }] }), entry('fp'), entry('lat'),
      entry('lp', { swappedFrom: 'Przysiad' }), entry('xx', { sets: [] }),
    ], items, (id) => names[id] ?? id)
    expect(d).toEqual([
      { kind: 'add', exerciseId: 'fp', name: 'Face pull' },
      { kind: 'swap', exerciseId: 'lp', name: 'Prasa nożna', replaces: 'sq', replacesName: 'Przysiad' },
    ])
  })
  it('inna liczba serii niż w planie (sumowana po wpisach); bez serii w planie i bez wyniku = brak różnicy', () => {
    const trzy = [1, 2, 3].map(() => ({ reps: 8, kg: 20 }))
    const d = sessionPlanDiff([entry('sq', { sets: trzy }), entry('sq', { sets: [{ reps: 8, kg: 20 }, { reps: null, kg: null }] }), entry('pu')],
      items, (id) => names[id] ?? id)
    expect(d).toEqual([{ kind: 'sets', exerciseId: 'sq', name: 'Przysiad', from: 3, to: 4 }])
    expect(sessionPlanDiff([entry('sq', { sets: [] })], items, (id) => id)).toEqual([])
    expect(applyDiffs(items, d)[0]).toMatchObject({ exerciseId: 'sq', sets: 4, reps: '6–8' })
    expect([1, 2, 4, 5, 12, 22, 25].map(seriesWord)).toEqual(['seria', 'serie', 'serie', 'serii', 'serii', 'serie', 'serii'])
    expect(importSummary({ sessions: 1, entries: 22, plans: 5, measurements: 0, phases: 2 }))
      .toBe('Wczytano: 1 sesja, 22 ćwiczenia, 5 planów, 2 fazy')
  })
  it('przyjęte różnice: dopisanie na końcu, zamiana z zachowaniem recepty', () => {
    const next = applyDiffs(items, [
      { kind: 'add', exerciseId: 'fp', name: 'Face pull' },
      { kind: 'swap', exerciseId: 'lp', name: 'Prasa nożna', replaces: 'sq' },
    ])
    expect(next[0]).toMatchObject({ exerciseId: 'lp', sets: 3, reps: '6–8' })
    expect(next.at(-1)).toEqual({ exerciseId: 'fp', sets: null, reps: null })
  })
  it('zapis do planu = nowa wersja z powodem; brak wyboru = bez zmian', async () => {
    const d = newDraft()
    d.days[0].items = [{ name: 'Przysiad', mode: 'weight', sets: '3', reps: '6–8', load: '60' }]
    d.days[1].items = [{ name: 'Martwy ciąg', mode: 'weight', sets: '3', reps: '5', load: '' }]
    const plan = await data.finishSetup(d)
    const s = await data.startSession(plan, plan.days[0].id)
    const [e] = await data.sessionEntries(s.id)
    await data.setSlot(e.id, 0, { reps: 6, kg: 60 })
    const fp = await data.addExerciseToSession(s.id, 'Face pull')
    await data.setSlot(fp.id, 0, { reps: 15, kg: 10 })
    await data.finishSession(s.id)
    const found = await data.sessionDiffs(s.id)
    expect(found?.diffs.map((x) => `${x.kind} ${x.name}`)).toEqual(['add Face pull', 'sets Przysiad'])   // 1 seria zamiast 3
    expect(await data.applySessionToPlan(s.id, [])).toBeNull()
    const v2 = await data.applySessionToPlan(s.id, found!.diffs.filter((x) => x.kind === 'add'))
    expect(v2?.version).toBe(2)
    expect(v2?.reason).toMatch(/^po sesji z /)
    expect(v2?.days[0].items.map((i) => i.exerciseId)).toEqual([plan.days[0].items[0].exerciseId, fp.exerciseId])
    expect(v2?.days[0].items[0].sets).toBe(3)                        // nieprzyjęta różnica serii: plan bez zmian
    expect((await data.sessionDiffs(s.id))?.diffs.map((x) => x.kind)).toEqual(['sets'])   // zostaje tylko ona
    const v3 = await data.applySessionToPlan(s.id, (await data.sessionDiffs(s.id))!.diffs)
    expect(v3?.days[0].items[0].sets).toBe(1)
    expect(await data.sessionDiffs(s.id)).toBeNull()                 // po przeniesieniu nie ma już różnic
  })
})

describe('pozostałe', () => {
  it('status fazy z daty (B20)', () => {
    expect(phaseStatusFor('2026-12-26', '2026-12-26')).toBe('ongoing')
    expect(phaseStatusFor('2026-12-01', '2026-12-26')).toBe('ongoing')
    expect(phaseStatusFor('2027-01-04', '2026-12-26')).toBe('planned')
  })
  it('instalacja i konto (B1–B3, B24)', () => {
    expect(installKind('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari', false)).toBe('ios')
    expect(installKind('Mozilla/5.0 (Linux; Android 15) Chrome/130', false)).toBe('android')
    expect(installKind('Mozilla/5.0 (iPhone) Instagram 300', false)).toBe('inapp')
    expect(installKind('Mozilla/5.0 (Windows NT 10.0) Chrome/130', false)).toBe('desktop')
    expect(installKind('anything', true)).toBe('installed')
    expect(signupFromHash('#/konto?nowe')).toBe(true)
    expect(signupFromHash('#/konto?kod=ab12cd')).toBe(true)
    expect(signupFromHash('#/konto')).toBe(false)
    expect(passwordError('krótkie')).toMatch(/8 znaków/)
    expect(passwordError('')).toBeNull()
    expect(repeatError('abcdefgh', 'abcdefgx')).toMatch(/różnią/)
    expect(repeatError('abcdefgh', '')).toBeNull()
  })
  it('zmiana sposobu zapisu zostawia serie i trafia do historii zmian (B13)', async () => {
    const e = await data.ensureExercise('Podciąganie', 'bodyweight')
    expect(e.mode).toBe('bodyweight')
    const next = await data.setExerciseMode(e.id, 'assist')
    expect(next.mode).toBe('assist')
    expect(next.rev).toBe(2)
    expect((await db.changes.toArray()).filter((c) => c.entityId === e.id)).toHaveLength(1)
    expect((await data.setExerciseMode(e.id, 'assist')).rev).toBe(2)   // bez zmiany — bez nowej rewizji
  })
  it('Ustawienia rozpoznają plik planu (B5)', async () => {
    await expect(data.importAll({ schema: 'trener.program/2', days: [] })).rejects.toThrow(/To plik planu/)
    await expect(data.importAll({ foo: 1 })).rejects.toThrow(/nie jest plik eksportu/)
  })
})
