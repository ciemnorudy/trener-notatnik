# Trener — notatnik: zasady aplikacji

## Produkt
**Notatnik, nie trener.** Zapis ma być szybki, swobodny i działać bez sieci.
- **Cel na dziś** w kratkach pochodzi tylko z reguły zapisanej w planie. Liczy go kod, nie model AI. Bez reguły kratki pokazują ostatnią sesję.
  Kratka nic nie zapisuje bez stuknięcia.
- **Rozpiska dojścia do 1RM** (`src/onerm.ts`) tylko po świadomym otwarciu; nic nie zapisuje i nie wypełnia kratek.
- **Nigdy:** inne podpowiedzi ciężarów, minutnik włączony domyślnie, wymuszone odklikiwanie serii, oceny, nieproszone powiadomienia.
- Wolny tekst (wariant, zdarzenia, notatka) to pełnoprawne dane.

## Dane
- Zapis do bazy wyłącznie przez `src/data.ts` (wyjątek: `src/sync.ts` wstawia to, co przyszło z serwera).
- Nic nie jest nadpisywane bez śladu: plan = nowa wersja, usunięcie = `deletedAt`, a poprawka zakończonej sesji, decyzja w skrzynce
  i zmiana planu mają wpis w `changes`.
- Rekordy mają UUID i `updatedAt`. Każda zmiana sesji lub jej ćwiczeń podnosi `session.rev` przez `touchSession`.
- Serwer tylko dopisuje rewizje (`supabase/schema.sql`), nigdy UPDATE ani DELETE. Reguły synchronizacji: `src/sync.ts`, połączenie: `src/remote.ts`.
- **Na zewnątrz tylko kontrakt:** eksport i synchronizacja przez `src/contract.ts`, zgodnie z `../docs/contracts/*.schema.json`.
  Zmiana kontraktu = nowa wersja schematu zaakceptowana przez właściciela, nie cicha zmiana mapowania.
- `tools/*.json` to prywatne dane właściciela: nigdy do gita ani na publiczny hosting.

## Progresja
- Reguła pozycji (`trener.program/4`) ma typ (`ladder` domyślny, `linear`, `sum`, `staged`, `none`), reakcję na porażkę i klucz historii;
  `ladder` bez szczebli: `repStep` i `spread`. Pozycja bez własnej reguły dziedziczy regułę planu (`Plan.defaultRule`, `logic.withPlanRule` w `data.slotFor`).
  Edytor: panel progresji `src/pages/ProgressionSheet.tsx`, podgląd `logic.rulePreview`.
  Liczenie: `logic.progressionTarget`; cel dla wpisu: `data.targetFor` (historia `data.targetHistory`, recepta alternatywy `data.slotFor`).
- Podstawa celu `data.targetBase` pomija wpisy z „Deload” i w trybie tekstowym. Przy `counterweight` postęp = mniej kg.
  Po przerwie dłuższej niż `BREAK_DAYS` (albo `break_days` z planu) cel nie rośnie (status `break`).
- Cel zapisuje się w `Entry.target` przy pierwszej serii roboczej i potem ma pierwszeństwo.
- Typ serii (`kind`) jest tylko w dzienniku: rozgrzewka i drop nie liczą się do celu, kompletu serii ani sygnału literówki.

## Kontrola
- Przed zmianą i po niej: `npm test`, `npx tsc -p tsconfig.json`, `npm run build`.
- Push na `main` publikuje aplikację na GitHub Pages: tylko za zgodą właściciela.
- Agent MCP (`mcp/`): czyta dokumenty kontraktu, zapisuje tylko pomiary i fazy i tylko przez `zaproponuj_*` → `zatwierdz`.
  Liczby z funkcji `src/`, nie z modelu. Budowanie: `npm run mcp:build`.
- Widoki HTML tylko lokalnie, żadnych artefaktów Claude.
