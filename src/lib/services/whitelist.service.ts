// Integracja z publicznym API wykazu podatników VAT ("biała lista") Ministerstwa Finansów.
// https://wl-api.mf.gov.pl — nie wymaga klucza; limit ok. 100 zapytań/dobę na IP w trybie pojedynczym.

const API_BASE = "https://wl-api.mf.gov.pl/api";
const TIMEOUT_MS = 10_000;

// Wykaz zmienia się raz na dobę, więc powtórne pytanie o ten sam NIP w ciągu
// kilku godzin nie wnosi nic poza zużyciem limitu.
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;
/**
 * Limit MF to ok. 100 zapytań na dobę na adres IP i dotyczy całego serwera,
 * nie pojedynczego użytkownika. Zostawiamy zapas na zapytania spoza aplikacji
 * i na to, że nieudane odpowiedzi też są liczone po stronie MF.
 */
const DAILY_REQUEST_BUDGET = 80;

const responseCache = new Map<string, { payload: unknown; expiresAt: number }>();
const dailyUsage = { day: "", requests: 0 };

function readCache(path: string, now: number): unknown | undefined {
  const entry = responseCache.get(path);
  if (!entry) return undefined;
  if (entry.expiresAt <= now) {
    responseCache.delete(path);
    return undefined;
  }
  return entry.payload;
}

function writeCache(path: string, payload: unknown, now: number): void {
  responseCache.set(path, { payload, expiresAt: now + CACHE_TTL_MS });
  while (responseCache.size > CACHE_MAX_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey === undefined) break;
    responseCache.delete(oldestKey);
  }
}

/** Zwraca false, gdy dzienny budżet zapytań do MF jest już wyczerpany. */
function consumeDailyBudget(day: string): boolean {
  if (dailyUsage.day !== day) {
    dailyUsage.day = day;
    dailyUsage.requests = 0;
  }
  if (dailyUsage.requests >= DAILY_REQUEST_BUDGET) return false;
  dailyUsage.requests += 1;
  return true;
}

export class WhitelistApiError extends Error {
  constructor(
    message: string,
    readonly kind: "not-found" | "unavailable",
  ) {
    super(message);
    this.name = "WhitelistApiError";
  }
}

export interface WhitelistSubject {
  name: string;
  address: string | null;
  accountNumbers: string[];
  statusVat: string | null;
}

export interface AccountCheckResult {
  assigned: boolean;
  requestId: string | null;
}

interface MfSubject {
  name?: string;
  workingAddress?: string | null;
  residenceAddress?: string | null;
  accountNumbers?: string[] | null;
  statusVat?: string | null;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

async function fetchMf(path: string): Promise<unknown> {
  const now = Date.now();
  const cached = readCache(path, now);
  if (cached !== undefined) return cached;

  // Zapytanie liczy się do limitu MF niezależnie od tego, czy się powiedzie,
  // więc budżet pobieramy przed próbą, a nie po udanej odpowiedzi.
  if (!consumeDailyBudget(todayIso())) {
    throw new WhitelistApiError(
      "Wyczerpano dzienny limit zapytań do wykazu podatników VAT. Spróbuj ponownie jutro.",
      "unavailable",
    );
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new WhitelistApiError(
      "Nie udało się połączyć z wykazem podatników VAT. Spróbuj ponownie później.",
      "unavailable",
    );
  }

  if (!response.ok) {
    // API MF zwraca 400 m.in. dla przekroczonego limitu dziennego zapytań.
    throw new WhitelistApiError(
      "Wykaz podatników VAT odrzucił zapytanie (możliwy limit dzienny API). Spróbuj ponownie później.",
      "unavailable",
    );
  }

  const payload = await response.json();
  // Cache'ujemy też odpowiedzi "nie znaleziono podmiotu": MF zwraca je z
  // kodem 200, a ponawianie ich zużywałoby limit tak samo jak trafienia.
  writeCache(path, payload, now);
  return payload;
}

/** Pobiera dane podmiotu z wykazu podatników VAT po numerze NIP (10 cyfr, bez separatorów). */
export async function lookupNip(nip: string): Promise<WhitelistSubject> {
  const payload = (await fetchMf(`/search/nip/${nip}?date=${todayIso()}`)) as {
    result?: { subject?: MfSubject | null };
  };

  const subject = payload.result?.subject;
  if (!subject?.name) {
    throw new WhitelistApiError(
      "Nie znaleziono podmiotu o podanym NIP w wykazie podatników VAT.",
      "not-found",
    );
  }

  return {
    name: subject.name,
    address: subject.workingAddress ?? subject.residenceAddress ?? null,
    accountNumbers: subject.accountNumbers ?? [],
    statusVat: subject.statusVat ?? null,
  };
}

/**
 * Weryfikuje przypisanie rachunku do podmiotu przez dedykowany endpoint wykazu.
 * W odróżnieniu od porównania z listą rachunków obsługuje też rachunki wirtualne.
 */
export async function checkBankAccount(
  nip: string,
  account: string,
): Promise<AccountCheckResult> {
  const payload = (await fetchMf(
    `/check/nip/${nip}/bank-account/${account}?date=${todayIso()}`,
  )) as {
    result?: { accountAssigned?: string; requestId?: string };
  };

  return {
    assigned: payload.result?.accountAssigned === "TAK",
    requestId: payload.result?.requestId ?? null,
  };
}
