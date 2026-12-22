import { NextRequest, NextResponse } from "next/server";
import { validateNip } from "@/lib/validators/nip";
import { normalizeBankAccount, validateBankAccount } from "@/lib/validators/iban";
import {
  checkBankAccount,
  lookupNip,
  WhitelistApiError,
} from "@/lib/services/whitelist.service";
import { successResponse } from "@/lib/api-utils";
import { createRateLimiter } from "@/lib/rate-limit";

// Trasa jest publiczna i sięga do zewnętrznego API z dziennym limitem, więc
// bez tego jeden klient mógłby wyczerpać budżet całej instancji. Próg jest
// wyraźnie powyżej tempa pracy formularza kontrahenta.
const lookupRateLimiter = createRateLimiter({ limit: 20, windowMs: 60_000 });

function clientKey(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || "unknown";
}

function whitelistErrorResponse(error: unknown) {
  if (error instanceof WhitelistApiError) {
    return NextResponse.json(
      { error: error.message },
      { status: error.kind === "not-found" ? 404 : 502 },
    );
  }
  console.error("Unhandled error:", error);
  return NextResponse.json({ error: "Wystąpił błąd serwera" }, { status: 500 });
}

/**
 * GET /api/contractors/lookup?nip=...            → dane podmiotu z białej listy
 * GET /api/contractors/lookup?nip=...&account=...→ weryfikacja rachunku na białej liście
 */
export async function GET(request: NextRequest) {
  const rateLimit = lookupRateLimiter.check(clientKey(request));
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Zbyt wiele zapytań do wykazu podatników VAT. Odczekaj chwilę." },
      {
        status: 429,
        headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
      },
    );
  }

  const nip = (request.nextUrl.searchParams.get("nip") ?? "").replace(/[\s-]/g, "");
  const nipCheck = validateNip(nip);
  if (!nipCheck.valid) {
    return NextResponse.json(
      { error: nipCheck.error ?? "Nieprawidłowy NIP" },
      { status: 400 },
    );
  }

  const accountRaw = request.nextUrl.searchParams.get("account");
  try {
    if (accountRaw !== null) {
      // Endpoint MF przyjmuje 26-cyfrowy NRB bez prefiksu kraju.
      const account = normalizeBankAccount(accountRaw);
      if (!/^\d{26}$/.test(account) || !validateBankAccount(account).valid) {
        return NextResponse.json(
          { error: "Nieprawidłowy numer rachunku bankowego" },
          { status: 400 },
        );
      }
      return successResponse(await checkBankAccount(nip, account));
    }
    return successResponse(await lookupNip(nip));
  } catch (error) {
    return whitelistErrorResponse(error);
  }
}
