import Decimal from "decimal.js";

export const MAX_MONEY = new Decimal("9999999999.99");

/** Kwota w groszach. Ujemna jest poprawna: tak wyglądają faktury korygujące. */
export function parseMoney(value: string): Decimal {
  const normalized = value.trim().replace(",", ".");

  if (!/^-?\d{1,10}(?:\.\d{1,2})?$/.test(normalized)) {
    throw new Error("Kwota musi być liczbą z maksymalnie 2 miejscami po przecinku");
  }

  const decimal = new Decimal(normalized);
  if (decimal.abs().greaterThan(MAX_MONEY)) {
    throw new Error("Kwota przekracza maksymalną dozwoloną wartość");
  }

  return decimal.isZero() ? new Decimal(0) : decimal;
}

export function normalizeMoney(value: string): string {
  return parseMoney(value).toFixed(2);
}

export function addMoney(left: string, right: string): string {
  return parseMoney(left).plus(parseMoney(right)).toFixed(2);
}

export function parsePercentage(value: string): Decimal {
  const normalized = value.trim().replace(",", ".");
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(normalized)) {
    throw new Error("Stawka VAT musi być liczbą od 0 do 100 z maksymalnie 2 miejscami po przecinku");
  }

  const percentage = new Decimal(normalized);
  if (percentage.greaterThan(100)) {
    throw new Error("Stawka VAT nie może przekraczać 100%");
  }
  return percentage;
}

export function calculateVatAmount(amountNet: string, vatRate: string): string {
  return parseMoney(amountNet)
    .times(parsePercentage(vatRate))
    .dividedBy(100)
    .toDecimalPlaces(2)
    .toFixed(2);
}

const COMMON_VAT_RATES = ["0", "23", "22", "8", "7", "5", "4", "3"];

/** Stawka, która daje dokładnie tę kwotę VAT, albo "" przy kilku stawkach. */
export function findVatRate(amountNet: string, amountVat: string): string {
  try {
    const vat = parseMoney(amountVat).toFixed(2);
    return (
      COMMON_VAT_RATES.find(
        (rate) => calculateVatAmount(amountNet, rate) === vat,
      ) ?? ""
    );
  } catch {
    return "";
  }
}

export interface AmountFields {
  amountNet: string;
  vatRate: string;
  amountVat: string;
}

/**
 * Przelicza kwoty po zmianie jednego pola formularza. Stawka jest tylko
 * skrótem: gdy wpisany VAT do niej nie pasuje, znika, zamiast nadpisać kwotę.
 */
export function recalculateAmounts(
  fields: AmountFields,
  changed: keyof AmountFields,
): AmountFields & { amountGross: string; error: string | null } {
  const next = { ...fields };
  try {
    if (next.vatRate.trim() !== "") {
      const fromRate = calculateVatAmount(next.amountNet, next.vatRate);
      if (changed !== "amountVat") {
        next.amountVat = fromRate;
      } else if (normalizeMoney(next.amountVat) !== fromRate) {
        next.vatRate = "";
      }
    }
    return {
      ...next,
      amountGross: addMoney(next.amountNet, next.amountVat),
      error: null,
    };
  } catch (error) {
    return {
      ...next,
      amountVat:
        changed === "amountVat" || next.vatRate.trim() === ""
          ? next.amountVat
          : "",
      amountGross: "",
      error: error instanceof Error ? error.message : "Nieprawidłowa kwota",
    };
  }
}

export function isGrossEqualToNetAndVat(
  amountNet: string,
  amountVat: string,
  amountGross: string
): boolean {
  try {
    return parseMoney(amountNet).plus(parseMoney(amountVat)).equals(parseMoney(amountGross));
  } catch {
    return false;
  }
}

const currencyFormatters = new Map<string, Intl.NumberFormat>();

function currencyFormatter(currency: string): Intl.NumberFormat {
  let formatter = currencyFormatters.get(currency);
  if (!formatter) {
    formatter = new Intl.NumberFormat("pl-PL", { style: "currency", currency });
    currencyFormatters.set(currency, formatter);
  }
  return formatter;
}

export function formatCurrency(value: string, currency: string): string {
  return currencyFormatter(currency).format(parseMoney(value).toNumber());
}

/** Cena jednostkowa: schemat FA dopuszcza do 8 miejsc po przecinku. */
export function formatUnitPrice(value: string, currency: string): string {
  return new Intl.NumberFormat("pl-PL", {
    style: "currency",
    currency,
    maximumFractionDigits: 8,
  }).format(Number(value));
}

export { Decimal };
