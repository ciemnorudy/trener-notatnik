import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { supabaseStore } from './supabase'
import * as t from './tools'

/** Agent MCP, krok 1 (A2): lokalny serwer stdio dla Claude Code / Claude Desktop. */

const INSTRUCTIONS = `Trener — notatnik treningowy Pawła. Narzędzia czytają te same dane co aplikacja (sesje, plan, pomiary, fazy).
Zasady:
- Liczby (szac. 1RM, zmiany wagi, tempo, BMI) bierz z narzędzi. Czego narzędzia nie liczą, tego nie licz w głowie — powiedz, że tego nie ma.
- Nie zgaduj dat ani powodów zmian: sprawdź w narzędziach (fazy z id pokazuje historię rewizji).
- Zapis: najpierw zaproponuj_*, pokaż podgląd użytkownikowi, a zatwierdz wywołaj dopiero po jego wyraźnym „tak”.
- Treningów (sesji, serii, planu) nie zmieniasz — zapisuje je aplikacja.
- Daty sesji z importu są przybliżone (górna granica); tak je opisuj.`

const server = new McpServer({ name: 'trener', version: '0.1.0' }, { instructions: INSTRUCTIONS })
const store = supabaseStore()

const text = (fn: () => Promise<string>) => async () => {
  try {
    return { content: [{ type: 'text' as const, text: await fn() }] }
  } catch (e) {
    return { content: [{ type: 'text' as const, text: `Błąd: ${(e as Error).message}` }], isError: true }
  }
}
const ro = { readOnlyHint: true }

server.registerTool('stan', { title: 'Stan teraz', description: 'Trwająca faza z wynikiem, ostatnie pomiary (z BMI/FFMI), 5 ostatnich sesji i aktywny plan. Zacznij od tego.', annotations: ro },
  text(() => t.stan(store)))

server.registerTool('sesje', {
  title: 'Lista sesji', description: 'Sesje treningowe od najnowszej. Daty RRRR-MM-DD; sesje z importu bez dokładnej daty są zawsze na liście.',
  inputSchema: { od: z.string().optional(), do: z.string().optional(), limit: z.number().int().min(1).max(200).optional() }, annotations: ro,
}, (a) => text(() => t.sesje(store, a))())

server.registerTool('sesja', { title: 'Jedna sesja', description: 'Wszystkie ćwiczenia i serie jednej sesji (id z listy sesji).', inputSchema: { id: z.string() }, annotations: ro },
  (a) => text(() => t.sesja(store, a.id))())

server.registerTool('historia_cwiczenia', {
  title: 'Historia ćwiczenia', description: 'Sesje jednego ćwiczenia od najnowszej, z szac. 1RM (Epley) przy ćwiczeniach z ciężarem. Nazwa albo alias.',
  inputSchema: { nazwa: z.string(), limit: z.number().int().min(1).max(200).optional() }, annotations: ro,
}, (a) => text(() => t.historiaCwiczenia(store, a.nazwa, a.limit))())

server.registerTool('pomiary', {
  title: 'Pomiary ciała', description: 'Ostatnie pomiary albo cała seria jednej miary (np. waga, pas, tkanka_tluszczowa).',
  inputSchema: { miara: z.string().optional(), limit: z.number().int().min(1).max(500).optional() }, annotations: ro,
}, (a) => text(() => t.pomiary(store, a))())

server.registerTool('fazy', {
  title: 'Fazy', description: 'Fazy (masa, redukcja…) z ramami i wynikiem. Z id: także historia zmian kcal/makro z datami zapisu.',
  inputSchema: { id: z.string().optional() }, annotations: ro,
}, (a) => text(() => t.fazy(store, a.id))())

server.registerTool('plan', { title: 'Aktywny plan', description: 'Aktywny plan treningowy: dni, ćwiczenia, recepta, alternatywy.', annotations: ro },
  text(() => t.plan(store)))

server.registerTool('zaproponuj_pomiar', {
  title: 'Propozycja pomiaru', description: 'Przygotowuje zapis pomiaru (nic nie zapisuje). Pomiar = jeden dzień; istniejący dzień dostaje poprawkę jako nową rewizję.',
  inputSchema: {
    data: z.string().describe('RRRR-MM-DD'),
    wartosci: z.array(z.object({ miara: z.string(), wartosc: z.number() })).min(1),
    notatka: z.string().optional(),
  },
}, (a) => text(() => t.zaproponujPomiar(store, a))())

server.registerTool('zaproponuj_zmiane_fazy', {
  title: 'Propozycja zmiany fazy', description: 'Przygotowuje zmianę kcal, makro, planu tempa, celu albo końca fazy (nic nie zapisuje). Bez id: trwająca faza. Powód trafia do notatki fazy z datą.',
  inputSchema: {
    id: z.string().optional(), kcal: z.number().nullable().optional(), bialko_g: z.number().nullable().optional(),
    tluszcz_g: z.number().nullable().optional(), wegle_g: z.number().nullable().optional(), tempo_kg_tydz: z.number().nullable().optional(),
    cel: z.string().optional(), koniec: z.string().nullable().optional(), powod: z.string(),
  },
}, (a) => text(() => t.zaproponujZmianeFazy(store, a))())

server.registerTool('zatwierdz', {
  title: 'Zatwierdź zapis', description: 'Zapisuje przygotowaną zmianę. Tylko po wyraźnym „tak” użytkownika na pokazany podgląd.',
  inputSchema: { kod: z.string() },
}, (a) => text(() => t.zatwierdz(store, a.kod))())

await server.connect(new StdioServerTransport())
