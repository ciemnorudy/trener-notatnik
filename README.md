# Trener — notatnik treningowy

Notatnik treningowy: przeglądarka na komputerze + wersja mobilna (PWA) do zapisu na sali.
Budowany od zera. Wszystko poza tym folderem (stary silnik `trener/`, skille, `docs/`) to **tylko materiał źródłowy**.

## Stan: iteracja 1 (2026-12-18)
Działa offline, dane w urządzeniu (IndexedDB). **Bez chmury i bez kont** — kopią jest eksport JSON.

| MVP z discovery | Iteracja 1 |
|---|---|
| 1. Start jednym dotknięciem, data automatycznie | ✓ |
| 2. Ćwiczenia z planu | ✓ edytor planu z wersjami |
| 3. Serie powt. × kg + furtka | ✓ wariant (zostaje do zmiany), zdarzenia, notatka |
| 4. Sygnał, nie blokada | ✓ skok > ×1,3, > 300 kg, > 50 powt.; skrzynka „Wymaga uwagi” |
| 5. Poprzednia sesja widoczna | ✓ przy ćwiczeniu + widok arkusza |
| 6. Nic wymuszone | ✓ bez odklikiwania, kolejność dowolna |
| 7. Offline-first | ✓ zapis lokalny; synchronizacja — iteracja 2 |

**Kontrakty (2026-12-18):** eksport „Format wymiany” w Ustawieniach daje dokumenty zgodne z `../docs/contracts/`
(`trener.session/1`, `trener.program/1`); test `src/contract.test.ts` waliduje je schematem. Model wewnętrzny może się różnić,
ale to, co wychodzi na zewnątrz (eksport, a w iteracji 2 synchronizacja), jest zgodne z kontraktem.
W aplikacji doszły: numer rewizji sesji (+1 przy każdej zmianie), zapis tekstem (furtka), zamiana ćwiczenia, notatka do sesji,
pewność daty, kopia nazwy ćwiczenia. Pola serii `assist` / `side` / `durationS` są w modelu i eksporcie, **bez UI** (do decyzji).

Poza MVP już jest: historia zmian (poprawki zakończonych sesji, decyzje w skrzynce, wersje planu), eksport JSON/CSV,
import (kopia lub historia), ekran nie gaśnie (wyłącznik), motyw jasny/ciemny.

## Uruchomienie
```
npm install
npm run dev        # http://localhost:5173
npm test           # testy logiki i danych (vitest + fake-indexeddb)
npm run build      # dist/ — statyczne pliki do hostingu (HTTPS wymagane dla PWA na telefonie)
```

## Import historii ze starego silnika
```
cd ..              # trener-robot
py app/tools/eksport_historii.py   # → app/tools/historia.json (poza gitem, to prywatne dane)
```
W aplikacji: Ustawienia → Wczytaj plik. Ponowny import scala (identyfikatory deterministyczne), nie dubluje.

## Następne iteracje (propozycja)
2. Konta + synchronizacja (Supabase, izolacja per konto) — telefon i komputer na tych samych danych, kolega na swoim koncie.
3. Poprawki z używania na sali.
4. Agent AI (MCP) w trybie projekt → „tak” → zapis.

## Pliki
- `src/db.ts` model danych · `src/data.ts` jedyne miejsce zapisu · `src/logic.ts` czyste funkcje (sygnały, formaty)
- `src/contract.ts` mapowanie na kontrakty (format wymiany) · `src/contract.test.ts` walidacja schematami z `../docs/contracts/`
- `src/pages/` ekrany · `tools/eksport_historii.py` import ze starego silnika
- [docs/vision-board.html](docs/vision-board.html) — wizja ekranów i mapowanie na MVP

## Źródła
`../docs/discovery.md` · `../docs/macierz-decyzje.md` · `../docs/prd-wejscie.md` · `../docs/reports/` · stary silnik (reguły jakości danych, model historii).
