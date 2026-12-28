# Trener — notatnik treningowy

Notatnik treningowy: przeglądarka na komputerze + wersja mobilna (PWA) do zapisu na sali.
Budowany od zera. Wszystko poza tym folderem (stary silnik `trener/`, skille, `docs/`) to **tylko materiał źródłowy**.

## Stan: iteracja 2 (2026-12-18)
Działa offline, dane najpierw w urządzeniu (IndexedDB). **Konto jest opcjonalne:** po zalogowaniu (Ustawienia → Konto
i synchronizacja) telefon i komputer mają te same dane; bez konta wszystko działa tylko lokalnie.

| MVP z discovery | Iteracja 1 |
|---|---|
| 1. Start jednym dotknięciem, data automatycznie | ✓ |
| 2. Ćwiczenia z planu | ✓ edytor planu z wersjami |
| 3. Serie powt. × kg + furtka | ✓ wariant (zostaje do zmiany), zdarzenia, notatka |
| 4. Sygnał, nie blokada | ✓ skok > ×1,3, > 300 kg, > 50 powt.; skrzynka „Wymaga uwagi” |
| 5. Poprzednia sesja widoczna | ✓ przy ćwiczeniu + widok arkusza |
| 6. Nic wymuszone | ✓ bez odklikiwania, kolejność dowolna |
| 7. Offline-first | ✓ zapis lokalny, synchronizacja w tle po odzyskaniu sieci |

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

## Plany i ćwiczenia (iteracja 3)
- **Plany** (`#/plan`): wiele planów, aktywny jeden (podpowiada kolejny trening na starcie). Ustaw jako aktywny, duplikuj, edytuj.
  Każdy zapis = nowa wersja planu; zmiana aktywnego planu też jest wersją (`status` w `trener.program/1`).
- **Treningi** (A, B, C…) należą do planu; do nowego planu kopiuje się je („Skopiuj trening z innego planu”).
  Przy ćwiczeniu: serie, powtórzenia, obciążenie (tekst), wariant, notatka — opis planu widoczny na sali, nie podpowiedź.
- **Ćwiczenia** (`#/plan/cwiczenia`): biblioteka z ustawieniami — sposób zapisu (ciężar × powt. / masa ciała / z gumą),
  domyślny wariant, notatka. Zmiana nazwy zostawia starą jako alias; archiwum zamiast usuwania.
  Synchronizowane przez nowy kontrakt `trener.exercise/1` (`../docs/kontrakt-cwiczen.md`, tabela `exercise_revisions`).
- Wariant na starcie sesji: z historii (zostaje do zmiany) → z planu → domyślny z biblioteki.

## Kolejność gum (iteracja 12)
- Ćwiczenie „z gumą” ma w ustawieniach **kolejność gum** (po jednej w wierszu, od najłatwiejszej do najtrudniejszej).
  Gumy użyte już w historii, a spoza listy, dopisuje się jednym kliknięciem.
- Seria pasuje do gumy po nazwie: wielkość liter, słowo „guma” i spacje nie mają znaczenia. Seria spoza listy zostaje tekstem.
- Wykres progresu takiego ćwiczenia pokazuje **najtrudniejszą gumę w sesji** (nazwy gum na osi). Bez listy — jak dotąd suma powtórzeń.
- Na sali lista tylko podpowiada nazwy gum przy wpisie. Niczego nie sugeruje.
- Kontrakt `trener.exercise/3` (`../docs/kontrakt-cwiczen.md`, E8–E11): pole `levels`. Baza: `exercise_revisions` przyjmuje /1, /2 i /3.

## Przekazanie planu (iteracja 11)
- W Planie: **„Wyślij plik”** przy każdym planie — jeden dokument `trener.program/2` z bieżącą wersją
  (treningi, ćwiczenia, recepta, alternatywy, zasady). Bez sesji, pomiarów i historii wersji. Na telefonie przez
  systemowe „Udostępnij”, na komputerze jako pobrany plik.
- **„Wczytaj plan z pliku”** tworzy nowy plan (nigdy nie nadpisuje istniejącego). Ćwiczenia łączą się z biblioteką
  po nazwie lub aliasie, brakujące są dopisywane (komunikat mówi które). Plan jest nieaktywny, chyba że to pierwszy plan
  na koncie; ta sama nazwa dostaje dopisek „(wczytany)”. Czyta też `trener.program/1`.
- Ustawienia ćwiczeń (tryb, odciążenie) nie jadą z planem — kontrakt planu ich nie zawiera.
- Bez zmian kontraktów i bazy.

## Pierwsza konfiguracja (26.12.2026)
Wdrożenie znalezisk z `../docs/ux-konfiguracja/index.html` (B1–B24 bez odłożonych B4, B15–B17). Logika bez ekranu: `src/setup.ts`
(testy `src/setup.test.ts`); ekrany: `Setup.tsx`, `PlanReady.tsx`, `AfterSession.tsx`, `BodyStart.tsx`, `PhaseWizard.tsx`, `SetupParts.tsx`.
- **Stepper „Start”** (`#/konfiguracja/2…5`): skąd plan → treningi (A/B, A/B/C, własne) → ćwiczenia w każdym treningu ze sposobem
  zapisu → serie, powtórzenia i ciężar startowy z podglądem kratek → zapis i ekran **„Plan gotowy”** (`#/plan/<id>/gotowe`).
  Pierwsze otwarcie bez planu i sesji zaczyna się od kroku 2; „Pomiń” wraca do zwykłego Startu. Szkic w ustawieniach urządzenia
  (`setup.draft`), Start pokazuje „Dokończ konfigurację”. Ćwiczenia powstają dopiero przy zapisie planu. Krok 1 (konto) to ekran logowania.
  „Przenoszę swoje dane” wczytuje kopię (Eksport JSON) od razu w kroku 2 i wraca na Start. „+ Nowy plan” w zakładce Plan otwiera stepper
  od kroku 3 (albo szkic, jeśli jest); obok link „pusty edytor”.
- **Konto:** w przeglądarce telefonu najpierw „Najpierw zainstaluj” (z kodem do skopiowania, bo aplikacja z ikony ma osobną pamięć);
  link `#/konto?kod=…` otwiera „Nowe konto” z wpisanym kodem; błędy haseł i kodu przy polach, sprawdzane po wyjściu z pola.
- **Kratka „? kg” (B12):** w trybie kg × powt. kratka bez ciężaru nie zapisuje serii, tylko otwiera wpis z kursorem w kg; kolejne kratki
  tej sesji biorą ciężar z serii wpisanej dziś (`logic.withTodayKg`, `needsKg`). W edytorze planu kolumna kg (ciężar startowy).
- **Sposób zapisu:** wybierany przy dodaniu ćwiczenia spoza biblioteki (plan, kreator, sala; domyślnie kg × powt.), zmieniany jednym
  stuknięciem na „Plan gotowy” i z ekranu ćwiczenia w sesji (`data.setExerciseMode`, wpis w historii zmian, zapisane serie bez zmian).
- **Nazwy (B7, D3):** podobna nazwa (wielkość liter, polskie znaki, jedna litera) zatrzymuje dodanie: „Masz już … Użyć go?”;
  lista ~25 nazw na start (`setup.STARTER`: same nazwy i sposób zapisu, bez planów i ciężarów).
- **Po sesji (B14, D5):** gdy sesja różni się od planu (ćwiczenie dodane, zamiana, inna liczba zrobionych serii niż w planie — tylko gdy
  plan podaje serie), ekran „Przenieść do planu?” z osobną decyzją
  przy każdej różnicy; nic nie jest zaznaczone z góry; zgoda = nowa wersja planu z powodem „po sesji z {data}”.
- **Ciało:** stepper „Ciało na start” (`#/cialo/start`: wzrost → waga i pas → więcej miar); wzrost jako linia profilu na stronie Ciało
  (zapis to pomiar z miarą `wzrost`, bez nowego pola); w formularzu pomiaru waga i pas na wierzchu, reszta w „Więcej miar” (pamięta wybór).
- **Fazy:** „Nowa faza” jako stepper (`#/cialo/fazy/nowa/1…5`) bez domyślnego rodzaju, status z daty startu, żywienie i aktywność do pominięcia,
  na końcu „Aktywny plan: …” i pole „Po zapisie ustaw jako aktywny” (domyślnie odznaczone). Edycja fazy: żywienie i aktywność zwinięte.
- Drobne: ustawienia ćwiczenia jako osobny ekran (`#/plan/cwiczenia/<id>`) z przykładami z sali; „Więcej” i „Zaawansowane” (RIR, skok,
  szczeble) w wierszu planu; podpowiedzi „np.”; błąd nazwy planu przy polu; „Wyłącz plan” z opisem; Ustawienia rozpoznają plik planu;
  puste zakładki mówią, co w nich będzie.
- Bez zmian kontraktów i bazy.

## Agent MCP, krok 1 (26.12.2026)
Projekt i decyzje A1–A6: `../docs/agent-mcp.md`. Kod: `mcp/` (Node, ten sam kontrakt i te same funkcje liczące co aplikacja).
- **Odczyt:** `stan`, `sesje`, `sesja`, `historia_cwiczenia`, `pomiary`, `fazy` (z id: historia zmian kcal/makro z datami), `plan`.
- **Zapis tylko pomiarów i faz**, w dwóch krokach: `zaproponuj_pomiar` / `zaproponuj_zmiane_fazy` dają podgląd i kod,
  `zatwierdz(kod)` zapisuje nową rewizję (kod ważny 15 min). Treningów agent nie zmienia. Powód zmiany fazy trafia do jej notatki z datą.
- Uruchomienie (raz): w `app/` `npm run mcp:login` — e-mail i hasło konta wpisujesz w terminalu; zapisuje się tylko sesja
  (`~/.trener/mcp-auth.json`, poza gitem). Wylogowanie: `npm run mcp:logout`.
- Claude Code w folderze `trener-robot` widzi serwer z `.mcp.json` (`node app/mcp/dist/server.mjs`); po zmianie kodu `npm run mcp:build`.
- Krok 2 (zdalny connector w claude.ai z OAuth) — jeszcze nie.

## Rozpiska dojścia do 1RM (T19, 26.12.2026)
- Ekran ćwiczenia → Więcej → „Rozpisz dojście do 1RM” (tylko ćwiczenia z ciężarem, bez odciążenia).
- Baza: najlepszy szac. 1RM (Epley) z 3 ostatnich sesji; serie do 10 powtórzeń mają pierwszeństwo.
- Rozgrzewka 50–90%, próby 95% i 100%, trzecia (102,5%) tylko gdy druga poszła gładko; krok 2,5 kg. Ostrzega przy starej, nieznanej dacie albo serii >10 powt.
- Jedyny wyjątek od „bez podpowiedzi ciężarów”: nic nie zapisuje i nie wypełnia kratek. Logika: `src/onerm.ts`.

## Logowanie przed użyciem (T7, 26.12.2026)
- Z serwerem (`VITE_SUPABASE_*` ustawione) aplikacja bez konta pokazuje tylko ekran logowania. Nie ma już „Dalej bez konta”.
- Konto zapisane na urządzeniu (`trener-auth`) wystarcza bez sieci, także gdy token wygasł — na sali bez zasięgu nie wylogowuje.
  Wylogowuje tylko „Wyloguj” albo serwer, który unieważnił sesję.
- Sesje zapisane wcześniej bez konta dołączają do konta przy pierwszym logowaniu (jak dotąd); ekran logowania mówi o tym z liczbą sesji.
  Dane przypisane wcześniej do innego konta: ekran prosi o zalogowanie tamtym kontem.
- Wersja bez serwera działa bez konta. Pierwsze logowanie na nowym urządzeniu wymaga internetu.

## Pominięta seria w kontrakcie (26.12.2026)
- Seria pominięta z menu kratki („Pomiń serię”, T17) idzie na inne urządzenia i do eksportu, na swoim miejscu.
- Kontrakt `trener.session/3` (`../docs/kontrakt-sesji-3.md`, S7–S8): pole serii `skipped: true`, wtedy `reps` i `kg` null.
  Aplikacja czyta /1–/3, zapisuje /3.
- Baza: `session_revisions` przyjmuje `trener.session/1`, `/2` i `/3` — **uruchom ponownie `supabase/schema.sql`**
  (migracja idempotentna), inaczej serwer odrzuci nowe rewizje sesji.

## Usuwanie sesji (iteracja 10)
- **Usunięcie sesji idzie na wszystkie urządzenia**, cofnięcie usunięcia też. Kontrakt `trener.session/2`
  (`../docs/kontrakt-sesji-2.md`): pole `status` (`active` / `deleted`); usunięcie to nowa rewizja z pełną treścią sesji.
- Konflikt jak przy każdej edycji (K4): późniejsza poprawka na innym urządzeniu przywraca sesję.
- Sesje usunięte przed tą wersją wyjdą na serwer jako usunięte przy pierwszej synchronizacji.
- Usunięta sesja nie jest „poprzednio” przy wpisie. Eksport („Format wymiany”) dalej tylko z aktywnymi sesjami.
- Baza: `session_revisions` przyjmuje `trener.session/1` i `/2` (migracja w `supabase/schema.sql`).

## Ciało domknięte (iteracja 9)
- **BMI i FFMI** w Ciele: wzrost to miara w katalogu (`wzrost`, cm), BMI/FFMI liczone w `src/metrics.ts` (`derived`), bez kategorii;
  pod „Z czego policzone” widać, które pomiary weszły do wyniku.
- **Podejrzane pomiary w „Wymaga uwagi”**: te same reguły co ostrzeżenie przy wpisie (`suspects`); „tak było” zapisuje się
  na tym urządzeniu dla tej wartości — poprawiony pomiar wraca do sprawdzenia, jeśli dalej odstaje.
- **Zmiany ram w fazie**: oś czasu kcal, makro i planu tempa w formularzu fazy — z rewizji na serwerze (wszystkie urządzenia),
  bez konta lub sieci z historii tego urządzenia.
- Bez zmian kontraktów i bazy.

## Recepta 2.0 (iteracja 8)
- Edytor planu: przy pozycji RIR, skok (kg albo opis, np. „lżejsza guma”) i alternatywy (inne ćwiczenia na to miejsce,
  każde z własnym ciężarem). Nad treningami pole „Opis i zasady planu”.
- „Ciężar teraz” i dół przedziału wzorem z arkusza (`lowerBound` w `src/logic.ts`) liczone **tylko w edytorze planu**, na kliknięcie
  „Wstaw”; zapisuje się to, co zostaje w polu. Na sali: linia „plan: 3 × 6–8 · RIR 2 · skok 5 kg” i alternatywy jako przyciski zamiany.
- Kontrakt `trener.program/2` (`../docs/kontrakt-planu-2.md`): aplikacja czyta v1 i v2, zapisuje v2. Tabela `program_revisions`
  musi przyjmować oba schematy — migracja w `supabase/schema.sql`, **przed publikacją**.

## Fazy i cele (iteracja 7)
- **Ciało → Fazy** (`#/cialo/fazy`): faza = typ (masa, lean bulk, redukcja, utrzymanie, przerwa), status, daty, cel, kcal i makro,
  plan tempa, aktywność, opcjonalny plan treningowy. Panel „Teraz”: trwająca faza, wynik z pomiarów, następna faza, braki.
- Trwa jedna faza: rozpoczęcie nowej kończy poprzednią (ze śladem w historii). Plan przypięty do fazy aktywuje się tylko przyciskiem.
- Wynik (waga, pas, % tłuszczu: start, teraz/koniec, zmiana, tempo) liczony w `src/phases.ts` z pomiarów, nie zapisywany.
  Wytyczne startowe to ściąga do przeczytania — nic z nich nie jest liczone.
- Kontrakt `trener.phase/1` (`../docs/kontrakt-faz.md`), synchronizacja jak pomiary; tabela `phase_revisions`
  w `supabase/schema.sql` — **przed publikacją** utwórz ją w bazie.

## Pomiary ciała (iteracja 6)
- Zakładka **Ciało** (`#/cialo`): pomiar = jeden dzień z dowolnym zestawem miar i uwagami; tabela pierwszy/ostatni/zmiana,
  wykres na każdą miarę, lista pomiarów (poprawka = nowa rewizja, usunięcie zostawia ślad).
- Katalog miar i sygnały literówek: `src/metrics.ts` (sygnał, nie blokada). Własne miary z prefiksem `x_` niosą nazwę i jednostkę.
- Kontrakt `trener.measurement/1` (`../docs/kontrakt-pomiarow.md`), synchronizacja jak ćwiczenia; tabela `measurement_revisions`
  w `supabase/schema.sql` — **przed publikacją** utwórz ją w bazie. Eksport/import kopii zawiera pomiary.

## Progres siły (iteracja 5)
- Historia → **Wykresy**: mały wykres na każde ćwiczenie (kolejność z planu); w historii ćwiczenia duży wykres + wartość przy każdej sesji.
- Miara (`src/logic.ts`): szacowany 1RM z najlepszej serii (Epley), suma powtórzeń dla masy ciała i gumy (także dla ćwiczenia
  „ciężarowego” prawie bez kg), najmniejsze odciążenie przy przełączniku odciążenia. Liczone na żądanie w historii — nie w trakcie sesji, bez ocen i rekordów.
- Wykres (`src/chart.tsx`, SVG bez bibliotek): linia na wariant (4 ostatnio używane), oś od danych, szczegóły po najechaniu;
  paleta zwalidowana na tle jasnym i ciemnym (zmienne `--s1…--s4` w `styles.css`).

## Dziennik jak arkusz (iteracja 4)
Parytet z arkuszem treningowym (mapa funkcji w prywatnym folderze `../knowledge/`, poza gitem).
- **Szybki wpis**: całe ćwiczenie jednym ciągiem („10×50, 8×60”, „5/5/5 × 60”, „3×5×100”, „10;50/7;60”, „8/8/6 czerwona”),
  podgląd przed wstawieniem; niejasny zapis to błąd, nie zgadywanie (`parseQuick` w `src/logic.ts`, testy `src/quick.test.ts`).
- **Historia ćwiczenia** `#/historia/c/<id>`: wszystkie sesje od najnowszej; wejście z arkusza historii, ekranu ćwiczenia i biblioteki.
- **Odciążenie**: w ustawieniach ćwiczenia (tryb ciężar) przełącznik „Kilogramy odciążają” — kolumna „kg odc.”, mniej = postęp.
  Kontrakt `trener.exercise/2` (pole `counterweight`, decyzja E7); dokumenty `/1` czytane jako `false`.
  Baza założona wcześniej potrzebuje migracji z `supabase/schema.sql` (blok „migracja /1 → /2”) **przed** publikacją.

## Synchronizacja (iteracja 2)
Serwer: Supabase (darmowy plan). Na serwer trafiają **wyłącznie dokumenty kontraktu** (`trener.session/1`, `trener.program/1`, `trener.exercise/1`).
- Tabele `session_revisions` / `program_revisions` tylko dopisują (bez UPDATE/DELETE) — każda wersja zostaje.
  RLS: każde konto widzi tylko swoje wiersze. Schemat: `supabase/schema.sql`.
- Wysyłka: sesje z lokalnym `rev` > ostatnio wysłanego. Konflikt (ten sam `rev` z dwóch urządzeń): przy tej samej treści
  nic się nie dzieje; przy różnej wysyłane jest `rev = max+1` (K4: wygrywa wyższy), przegrana wersja zostaje na serwerze,
  a w historii zmian pojawia się wpis.
- Pobieranie: najnowsze rewizje z widoku `session_latest`; lokalne niewysłane zmiany mają pierwszeństwo.
  Ostrzeżenia o podejrzanych seriach każde urządzenie liczy samo (K13); „tak było naprawdę” zostaje na urządzeniu.
- Kiedy: start, powrót do aplikacji, odzyskanie sieci, co 2 min, kilka sekund po zmianie (w trakcie sesji co ~20 s), przycisk.
- Konto: ekran `#/konto` — logowanie albo założenie konta e-mailem i hasłem (otwarta rejestracja, bez kodu zaproszenia
  od 28.12.2026; link `#/konto?nowe` otwiera od razu „Nowe konto”); bez potwierdzania e-mailem (link z maila nie otwiera się
  w zainstalowanej aplikacji na iPhonie).
  Reset hasła: właściciel w panelu Supabase (Authentication → Users).
- Urządzenie z danymi jednego konta nie wyśle ich na inne (trzeba się zalogować tamtym kontem albo usunąć dane).

Konfiguracja (jednorazowo, właściciel):
1. Utwórz projekt na supabase.com → SQL Editor → wklej i uruchom `supabase/schema.sql`.
2. Authentication → Sign In / Providers: „Allow new users to sign up” włączone, „Confirm email” wyłączone
   (rejestracja jest otwarta: każdy z linkiem może założyć konto, dane rozdziela RLS).
3. Konta zakłada się w aplikacji (Nowe konto: e-mail + hasło).
4. Project Settings → API: `Project URL` i klucz `anon public` (jawny z założenia — dane chroni logowanie + RLS).
5. Lokalnie: `.env.local` z `VITE_SUPABASE_URL=…` i `VITE_SUPABASE_ANON_KEY=…`.
   Publikacja: `gh variable set VITE_SUPABASE_URL` i `gh variable set VITE_SUPABASE_ANON_KEY` w repo, potem push.
Bez tych zmiennych aplikacja buduje się normalnie i działa jak w iteracji 1 (sekcja konta mówi „brak serwera”).

## Następne iteracje (propozycja)
3. Poprawki z używania na sali.
4. Agent AI (MCP) w trybie projekt → „tak” → zapis.

## Pliki
- `src/db.ts` model danych · `src/data.ts` jedyne miejsce zapisu · `src/logic.ts` czyste funkcje (sygnały, formaty)
- `src/contract.ts` mapowanie na kontrakty (format wymiany) · `src/contract.test.ts` walidacja schematami z `../docs/contracts/`
- `src/sync.ts` reguły synchronizacji (interfejs `Remote`, testy na serwerze w pamięci: `src/sync.test.ts`)
  · `src/remote.ts` Supabase · `src/syncEngine.ts` kiedy synchronizować + stan dla UI · `supabase/schema.sql`
- `src/pages/Plans.tsx` lista planów · `PlanEdit.tsx` edytor planu i treningów · `Exercises.tsx` biblioteka ćwiczeń · `ExerciseHistory.tsx` historia jednego ćwiczenia · `src/chart.tsx` wykresy · `Body.tsx` + `src/metrics.ts` pomiary ciała
- `src/setup.ts` pierwsza konfiguracja (podobne nazwy, lista nazw, różnice sesja/plan) · `src/pages/Setup.tsx` stepper planu · `PlanReady.tsx` · `AfterSession.tsx` · `BodyStart.tsx` · `PhaseWizard.tsx`
- `src/pages/` ekrany · `tools/eksport_historii.py` import ze starego silnika
- [docs/vision-board.html](docs/vision-board.html) — wizja ekranów i mapowanie na MVP

## Źródła
`../docs/discovery.md` · `../docs/macierz-decyzje.md` · `../docs/prd-wejscie.md` · `../docs/reports/` · stary silnik (reguły jakości danych, model historii).
