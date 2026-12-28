# Trener — notatnik (nowa aplikacja)

Ten folder to nowy produkt. Stary silnik (`../trener/`), skille i `../docs/` to tylko materiał źródłowy — nie dopasowuj aplikacji do nich.

Zasady produktu (discovery, `../docs/discovery.md`): **notatnik, nie trener**. Nigdy: podpowiedzi ciężarów, minutnik włączony domyślnie,
odklikiwanie serii, oceny, nieproszone powiadomienia.
Jedyny wyjątek: rozpiska dojścia do 1RM (T19, `src/onerm.ts`) — tylko po świadomym otwarciu, nic nie zapisuje i nie wypełnia kratek.
Zmiana decyzji (Paweł, 26.12.2026, `../docs/buglog-review-2026-12-26.md` #2/#6): znak wodny kratek pokazuje cel na dziś
z reguły progresji zapisanej w planie (serie, przedział, skok, szczeble — PROG-001, `logic.progressionTarget`).
Liczy kod, nie model; bez reguły w planie kratki przepisują ostatnią sesję jak dotąd. Kratka nic nie zapisuje bez stuknięcia.
Podstawa celu: `data.targetBase` — pomija wpisy z „Deload” i w trybie tekstowym; przy `counterweight` postęp = mniej kg;
po przerwie > `BREAK_DAYS` (albo `break_days` z planu) cel nie rośnie (status `break`). Decyzja Pawła 26.12: `../docs/macierz-decyzje.md` („Propozycje z researchu planów”).
Od `trener.program/3` reguła ma typ (`ladder` domyślny, `linear`, `sum`, `staged`, `none`), reakcję na porażkę i klucz historii; cel dla wpisu: `data.targetFor`
(historia `data.targetHistory`, recepta alternatywy `data.slotFor`). Cel zapisuje się w `Entry.target` przy pierwszej serii roboczej i potem ma pierwszeństwo.
Typ serii (`kind`) tylko w dzienniku: rozgrzewka i drop nie liczą się do celu, kompletu serii ani sygnału literówki.
Wolny tekst (wariant, zdarzenia, notatka) to pełnoprawne dane.

Kod:
- zapis do bazy wyłącznie przez `src/data.ts` (wyjątek: `src/sync.ts` wstawia to, co przyszło z serwera); poprawka zakończonej sesji / decyzja w skrzynce / zmiana planu → wpis w `changes`;
  nic nie jest nadpisywane bez śladu (plan = nowa wersja, usunięcie = `deletedAt`);
- rekordy z UUID i `updatedAt`; synchronizacja: `src/sync.ts` (reguły, testowane na serwerze w pamięci),
  `src/remote.ts` (Supabase), serwer tylko dopisuje rewizje (`supabase/schema.sql`) — nigdy UPDATE/DELETE;
- **na zewnątrz tylko kontrakt:** eksport/synchronizacja przez `src/contract.ts`, zgodnie z `../docs/contracts/*.schema.json`
  (zaakceptowane przez właściciela); zmiana kontraktu = nowa wersja schematu, nie cicha zmiana mapowania;
- każda zmiana sesji lub jej ćwiczeń podnosi `session.rev` (kontrakt K4) — przez `touchSession` w `data.ts`;
- agent MCP (`mcp/`, `../docs/agent-mcp.md`): czyta dokumenty kontraktu, zapisuje tylko pomiary i fazy i tylko przez
  `zaproponuj_*` → `zatwierdz`; liczby z funkcji `src/` (nie w modelu); budowanie `npm run mcp:build`;
- przed zmianą i po niej: `npm test`, `npx tsc -p tsconfig.json`, `npm run build`;
- `tools/historia.json` to prywatne dane właściciela — nigdy do gita ani do publicznego hostingu.

Pliki HTML/widoki tylko lokalnie — żadnych artefaktów Claude na tym koncie.
