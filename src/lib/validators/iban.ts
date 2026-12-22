export function validateBankAccount(
  account: string
): { valid: boolean; error?: string } {
  const cleaned = account.replace(/\s/g, "").toUpperCase();
  const digits = /^\d{26}$/.test(cleaned) ? `PL${cleaned}` : cleaned;

  if (
    digits.startsWith("PL")
      ? !/^PL\d{26}$/.test(digits)
      : !/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(digits)
  ) {
    return {
      valid: false,
      error: "Podaj numer rachunku: 26 cyfr (NRB) albo IBAN z kodem kraju",
    };
  }

  const rearranged = digits.slice(4) + digits.slice(0, 4);

  const numericString = rearranged
    .split("")
    .map((char) => {
      const code = char.charCodeAt(0);
      if (code >= 65 && code <= 90) {
        return (code - 55).toString();
      }
      return char;
    })
    .join("");

  const remainder = BigInt(numericString) % 97n;

  if (remainder !== 1n) {
    return { valid: false, error: "Nieprawidłowa suma kontrolna numeru rachunku" };
  }

  return { valid: true };
}

/** Zapis używany w bazie: polski NRB bez prefiksu kraju, zagraniczny pełny IBAN. */
export function normalizeBankAccount(account: string): string {
  return account.replace(/[\s-]/g, "").toUpperCase().replace(/^PL/, "");
}

/**
 * Rachunek z faktury elektronicznej. Schemat dopuszcza też numery spoza IBAN,
 * a taki numer nie może zablokować importu całej faktury.
 */
export function importableBankAccount(account?: string | null): string | null {
  if (!account || !validateBankAccount(normalizeBankAccount(account)).valid) {
    return null;
  }
  return normalizeBankAccount(account);
}

/** Grupuje numer podczas wpisywania. Litera na początku oznacza IBAN. */
export function formatBankAccountInput(value: string): string {
  if (/^\s*[a-z]/i.test(value)) {
    const iban = value.replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 34);
    return iban.replace(/(.{4})(?=.)/g, "$1 ");
  }
  const digits = value.replace(/\D/g, "").slice(0, 26);
  return `${digits.slice(0, 2)} ${digits.slice(2).replace(/(.{4})(?=.)/g, "$1 ")}`.trim();
}
