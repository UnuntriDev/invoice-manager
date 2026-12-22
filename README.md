# Invoice Manager

Aplikacja webowa do obsługi faktur kosztowych i sprzedażowych. Faktury z plików XML i PDF
trafiają do bufora, a po akceptacji do rejestru. Kategorie przypisują się same na podstawie
kontrahenta i reguł.

**Import z KSeF działa na razie na danych przykładowych.** Harmonogram, walidacja, wykrywanie
duplikatów i zapis są gotowe, ale klient nie łączy się jeszcze z prawdziwym API KSeF.

**Stack:** Next.js 16 (App Router), React 19, TypeScript, Prisma 7, PostgreSQL, Zod,
TanStack Table i Query, shadcn/ui, Docker

![Przegląd aplikacji](docs/demo.gif)

## Uruchomienie

Wymagane: Node.js 22+, npm, PostgreSQL (lub Docker).

```bash
git clone <repo-url>
cd invoice-manager
cp .env.example .env          # ustaw COMPANY_NIP i CRON_SECRET
docker compose up -d db
npm ci
npx prisma migrate deploy
npx prisma db seed            # 5 kontrahentów, 10 kategorii, 13 dokumentów, 3 harmonogramy, 3 reguły
npm run dev                   # http://localhost:3000
```

Przy aktualizacji istniejącej bazy najpierw wykonaj kopię zapasową, następnie
uruchom `npm run db:preflight`, a dopiero potem `npx prisma migrate deploy`.
Preflight zakłada, że dotychczasowy schemat z tabelą `Category` już istnieje.
Pełna procedura aktualizacji znajduje się w [`docs/deployment.md`](docs/deployment.md).

Alternatywnie jedną komendą przez Docker:

```bash
docker compose up --build     # DB + migracje + app
```

Profil Docker celowo nie uruchamia seeda automatycznie. Dane demonstracyjne
można dodać jawnie z hosta przez `npx prisma db seed`, gdy baza z compose jest
dostępna na `localhost:5432`.

Seed jest idempotentny i bezpieczny do wielokrotnego uruchomienia.

### Zmienne środowiskowe

Skopiuj `.env.example` do `.env` i ustaw wartości odpowiednie dla środowiska.
Pliki `.env*` poza wersjonowanym `.env.example` są ignorowane przez Git.

| Zmienna | Wymagana | Opis |
|---------|----------|------|
| `DATABASE_URL` | tak | Łańcuch połączenia PostgreSQL używany przez Prisma |
| `COMPANY_NIP` | tak | Poprawny NIP własnej firmy; decyduje o kierunku faktury XML/KSeF |
| `KSEF_ENV` | nie | Obecnie obsługiwane jest `mock`, które jest też wartością domyślną |
| `KSEF_NIP` | w profilu produkcyjnym | NIP podmiotu; zarezerwowany dla realnego adaptera KSeF |
| `KSEF_TOKEN` | w profilu produkcyjnym | Sekret zarezerwowany dla realnego adaptera KSeF; nie wolno go commitować ani wystawiać jako `NEXT_PUBLIC_*` |
| `CRON_SECRET` | tak dla endpointu crona | Losowy, długi sekret przekazywany jako `Authorization: Bearer ...` |
| `UPLOAD_DIR` | nie | Katalog trwałego storage; domyślnie `./uploads` |
| `MAX_FILE_SIZE_MB` | nie | Maksymalny rozmiar pliku PDF/XML; domyślnie 10 MB |

Wartości w `.env.example` służą wyłącznie do lokalnego uruchomienia w trybie
mock. Przed wdrożeniem ustaw osobne, losowe sekrety i trwały wolumen dla
`UPLOAD_DIR`; szczegóły zawiera [`docs/deployment.md`](docs/deployment.md).

### Testowanie uploadu XML

Konfiguracja demonstracyjna z `.env.example` używa
`COMPANY_NIP=9876543210` dla firmy Gumijagoda. Wgrywany XML FA(2)/FA(3) musi
zawierać ten NIP dokładnie po jednej stronie dokumentu:

- NIP firmy jako nabywca: dokument jest rozpoznawany jako faktura kosztowa,
  a sprzedawca zostaje kontrahentem;
- NIP firmy jako sprzedawca: dokument jest rozpoznawany jako faktura
  sprzedażowa, a nabywca zostaje kontrahentem.

Jeżeli NIP z `COMPANY_NIP` nie występuje ani jako sprzedawca, ani jako nabywca,
aplikacja celowo odrzuca dokument komunikatem o niedopasowanym NIP-ie. Nie jest
to błąd parsera: bez tej informacji nie da się jednoznacznie określić kierunku
faktury. Istnienie jednego z NIP-ów XML w bazie kontrahentów nie zastępuje tej
kontroli i aplikacja nie zgaduje własnej firmy na podstawie kontrahentów.

Przy testowaniu własnym plikiem ustaw `COMPANY_NIP` na NIP swojej firmy obecny
w XML, a następnie uruchom aplikację ponownie. Na Railway zmiana tej wartości
w sekcji Variables powoduje ponowne wdrożenie usługi. Plik przyjęty poprawnie
trafia do bufora i dopiero po akceptacji pojawia się w rejestrze.

## Architektura

```
React UI  →  Route Handlers (walidacja Zod)  →  Service Layer  →  Prisma ORM  →  PostgreSQL
                                                     ↕
                                              IKSeFClient (adapter)
                                              MockKSeFClient
```

- Logika biznesowa w warstwie serwisów, nie w komponentach ani route handlerach
- Plik trafia na dysk przed zapisem w bazie i jest usuwany, gdy zapis się nie uda. Pliki po skasowanych
  dokumentach czyści osobne zadanie, które ponawia nieudane próby.
- Parser czyta faktury w układzie oficjalnych schematów FA(2) i FA(3). Gdy kwot brakuje albo się nie
  sumują, odrzuca plik, zamiast zapisać błędną kwotę.
- Odrzucenie faktury w buforze usuwa ją i zapamiętuje jej numer KSeF, więc kolejne pobranie jej nie
  przywróci.
- Kategorie tworzą drzewo. Zapis jest blokowany, jeśli powstałby cykl albo dwie takie same nazwy na jednym
  poziomie.

## Kluczowe decyzje

| Obszar | Decyzja | Dlaczego |
|--------|---------|----------|
| Obieg dokumentów | Status BUFFER/ACCEPTED na jednej tabeli | Jedno źródło prawdy zamiast duplikacji |
| KSeF | Interfejs `IKSeFClient` | Prawdziwy klient zastąpi przykładowego bez zmian w imporcie |
| Duplikaty | Numer KSeF oraz numer faktury, kontrahent i kierunek | Import można powtórzyć, a faktura kosztowa i sprzedażowa mogą mieć ten sam numer |
| Akceptacja bufora | `SELECT ... FOR UPDATE` + weryfikacja count | Atomowa akceptacja wielu dokumentów |
| Harmonogram | Rozproszony lease z heartbeat i TTL | Bezpieczna współbieżność wielu instancji |
| Kwoty | decimal.js, brutto = netto + VAT w schemacie Zod | Brak błędów zaokrągleń float |
| Waluta | Kod przy każdym dokumencie, bez przeliczania | Faktura w euro nie wygląda jak złotowa |
| Upload | Magic bytes + UTF-8 decode + MIME cross-check | Walidacja treści, nie tylko rozszerzenia |
| XML | Blokada DTD/ENTITY, limit znaków, `processEntities: false` | Ochrona przed XXE i billion laughs |
| Załączniki | Path traversal: `normalizeKey` + `path.relative` | Dwuwarstwowa ochrona przed wyjściem z katalogu |

## Pozostałe funkcje

- **Dane kontrahenta po NIP.** Przycisk „Pobierz dane" pobiera nazwę, adres i status VAT z wykazu
  podatników VAT Ministerstwa Finansów (`wl-api.mf.gov.pl`), który nie wymaga klucza.
- **Biała lista VAT.** Przycisk „Zweryfikuj" sprawdza numer rachunku w tym samym wykazie, także
  rachunki wirtualne.
- **Reguły kategoryzacji.** Słowa kluczowe są szukane w nazwie kontrahenta, numerze dokumentu
  albo nazwach towarów i usług (tylko XML i KSeF).
  Pierwszeństwo ma domyślna kategoria kontrahenta, potem reguła o wyższym priorytecie, a przy
  równym priorytecie ta z dłuższą frazą.

## Testy

```bash
npm run lint
npm run typecheck
npm test              # testy jednostkowe (Jest)
npm run test:e2e      # testy w przeglądarce (Playwright, wymagają działającej aplikacji)
npm run build
```

Testy jednostkowe obejmują między innymi parser XML FA(2) i FA(3), walidację NIP i IBAN,
bezpieczeństwo wgrywanych plików, wykrywanie duplikatów i równoległe uruchomienia harmonogramu.

Testy Playwright przechodzą przez formularze i pełny obieg: import przykładowych faktur KSeF,
bufor, akceptacja, rejestr. Działają na bazie deweloperskiej i usuwają po sobie rekordy. Przed
pierwszym uruchomieniem wykonaj `npx playwright install chromium`.

## Ograniczenia

- **Brak logowania i ról.** Każdy, kto zna adres aplikacji, może czytać i zmieniać dane, więc nie
  wystawiaj jej publicznie z prawdziwymi fakturami.
- Import z KSeF korzysta z danych przykładowych.
- Faktura XML musi mieć polski NIP po obu stronach, więc sprzedaż dla zagranicznego nabywcy bez NIP
  trzeba dodać ręcznie.
- Tekst jest odczytywany z PDF-ów, ale nie ze skanów, bo nie ma OCR.
- Załączniki leżą na dysku, więc serwer potrzebuje trwałego wolumenu pod `/app/uploads`.

## Co dalej

1. Klient prawdziwego API KSeF 2.0
2. Logowanie i role
3. OCR skanów
4. Historia zmian dokumentów
5. Załączniki w S3 lub Azure Blob

## Założenia projektowe

- Upload trafia do bufora (spójny obieg ze źródłem KSeF)
- Dokumenty ręczne trafiają bezpośrednio do rejestru
- Auto-kategoryzacja nie nadpisuje ręcznie przypisanej kategorii
- Typy systemowe nie mogą być usunięte
- NIP firmy pochodzi ze zwalidowanego `COMPANY_NIP`, nie jest zgadywany
- Harmonogram wymaga stale działającego procesu Node z rozproszonym lease w PostgreSQL

## Licencja

Projekt jest udostępniany na licencji MIT. Szczegóły znajdują się w pliku
[`LICENSE`](LICENSE).
