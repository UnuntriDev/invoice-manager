import { XMLParser } from "fast-xml-parser";
import { Decimal, parseMoney } from "@/lib/money";

export interface ParsedInvoice {
  schemaVersion: number;
  invoiceNumber: string;
  issueDate: string;
  saleDate: string;
  /** Najwcześniejszy termin; komplet jest w `dueDates`. */
  dueDate?: string;
  dueDates: string[];
  currency: string;
  seller: {
    nip: string;
    name: string;
    address?: string;
  };
  buyer: {
    nip: string;
    name: string;
    address?: string;
  };
  lineItems: Array<{
    lineNumber: number;
    description: string;
    unit?: string;
    quantity: number;
    /** Do 8 miejsc po przecinku, więc nie jest kwotą w groszach. */
    unitPriceNet: string;
    amountNet: string;
    /** Wartość P_12 ze schematu, np. "23", "0 KR", "zw", "np I". */
    vatRate: string;
  }>;
  amountNet: string;
  amountVat: string;
  amountGross: string;
  bankAccountNumber?: string;
}

export const MAX_KSEF_XML_CHARACTERS = 2_000_000;

export function assertSafeKSeFXml(xmlString: string): void {
  if (xmlString.length === 0) {
    throw new Error("Plik XML jest pusty");
  }
  if (xmlString.length > MAX_KSEF_XML_CHARACTERS) {
    throw new Error("Plik XML przekracza bezpieczny limit 2 000 000 znaków");
  }
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xmlString)) {
    throw new Error("Deklaracje DTD i encje XML nie są dozwolone");
  }
}

type XmlNode = Record<string, unknown>;

const REPEATED_ELEMENTS = new Set([
  "FaWiersz",
  "TerminPlatnosci",
  "RachunekBankowy",
]);

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  // Wszystko zostaje tekstem: konwersja na liczby zmieniłaby numer "1.10" w "1.1".
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => REPEATED_ELEMENTS.has(name),
  // Encje dekodujemy sami, już po odrzuceniu deklaracji DTD.
  processEntities: false,
  tagValueProcessor: (_name, value) => decodeXmlEntities(value),
  maxNestedTags: 100,
});

// Podstawy opodatkowania i kwoty VAT leżą w schemacie bezpośrednio w <Fa>.
// Pola P_14_xW to VAT przeliczony na złote, więc nie wchodzą do sumy.
const NET_FIELDS = [
  "P_13_1",
  "P_13_2",
  "P_13_3",
  "P_13_4",
  "P_13_5",
  "P_13_6_1",
  "P_13_6_2",
  "P_13_6_3",
  "P_13_7",
  "P_13_8",
  "P_13_9",
  "P_13_10",
  "P_13_11",
];
const VAT_FIELDS = ["P_14_1", "P_14_2", "P_14_3", "P_14_4", "P_14_5"];

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeXmlEntities(value: string): string {
  return value.replace(
    /&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi,
    (entity, hex?: string, decimal?: string, name?: string) => {
      if (name) return NAMED_ENTITIES[name.toLowerCase()];
      const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    },
  );
}

function node(parent: XmlNode, name: string): XmlNode | undefined {
  const value = parent[name];
  return typeof value === "object" && value !== null
    ? (value as XmlNode)
    : undefined;
}

function nodes(parent: XmlNode | undefined, name: string): XmlNode[] {
  const value = parent?.[name];
  return Array.isArray(value)
    ? value.filter((item) => typeof item === "object" && item !== null)
    : [];
}

function text(parent: XmlNode | undefined, name: string): string {
  const value = parent?.[name];
  return typeof value === "string" ? value : "";
}

function readMoney(parent: XmlNode, name: string): Decimal | null {
  const value = text(parent, name);
  if (!value) return null;
  try {
    return parseMoney(value);
  } catch {
    throw new Error(`Nieprawidłowa kwota w polu ${name}: ${value}`);
  }
}

function sumFields(parent: XmlNode, names: string[]): Decimal | null {
  const amounts = names
    .map((name) => readMoney(parent, name))
    .filter((amount) => amount !== null);
  return amounts.length > 0 ? Decimal.sum(...amounts) : null;
}

/**
 * Kwota brutto pochodzi wprost z P_15. Brak albo niezgodność kwot kończy się
 * błędem: faktura zapisana z zerem byłaby gorsza niż odrzucona.
 */
function readAmounts(fa: XmlNode, rows: XmlNode[]) {
  const gross = readMoney(fa, "P_15");
  if (!gross) throw new Error("Brak kwoty należności ogółem (P_15)");

  let net = sumFields(fa, NET_FIELDS);
  let vat = sumFields(fa, VAT_FIELDS) ?? new Decimal(0);

  if (!net) {
    const rowAmounts = rows.map((row) => readMoney(row, "P_11"));
    if (rowAmounts.length === 0 || rowAmounts.includes(null)) {
      throw new Error("Brak kwoty netto (P_13) na fakturze");
    }
    net = Decimal.sum(...rowAmounts.filter((amount) => amount !== null));
    vat = gross.minus(net);
  }

  if (!net.plus(vat).equals(gross)) {
    throw new Error(
      `Netto ${net.toFixed(2)} i VAT ${vat.toFixed(2)} nie sumują się do kwoty należności ${gross.toFixed(2)} (P_15)`,
    );
  }

  return {
    amountNet: net.toFixed(2),
    amountVat: vat.toFixed(2),
    amountGross: gross.toFixed(2),
  };
}

function parseLineItem(row: XmlNode): ParsedInvoice["lineItems"][number] {
  return {
    lineNumber: Number(text(row, "NrWierszaFa") || 0),
    description: text(row, "P_7"),
    unit: text(row, "P_8A") || undefined,
    quantity: Number(text(row, "P_8B") || 0),
    unitPriceNet: text(row, "P_9A"),
    amountNet: readMoney(row, "P_11")?.toFixed(2) ?? "",
    vatRate: text(row, "P_12"),
  };
}

function extractParty(party: XmlNode): ParsedInvoice["seller"] {
  const identity = node(party, "DaneIdentyfikacyjne");
  const address = node(party, "Adres");

  return {
    nip: text(identity, "NIP"),
    name: text(identity, "Nazwa") || "Nieznany",
    address:
      [text(address, "AdresL1"), text(address, "AdresL2")]
        .filter(Boolean)
        .join(", ") || undefined,
  };
}

function parseInvoiceRoot(xmlString: string): XmlNode {
  assertSafeKSeFXml(xmlString);
  const invoice = node(parser.parse(xmlString, true) as XmlNode, "Faktura");
  if (!invoice) {
    throw new Error("Nieprawidłowy format XML: brak elementu głównego 'Faktura'");
  }
  return invoice;
}

/** Czyta fakturę FA(2) lub FA(3) według schematów opublikowanych na crd.gov.pl. */
export function parseKSeFXml(xmlString: string): ParsedInvoice {
  const invoice = parseInvoiceRoot(xmlString);

  const seller = node(invoice, "Podmiot1");
  if (!seller) throw new Error("Brak danych sprzedawcy (Podmiot1)");
  const buyer = node(invoice, "Podmiot2");
  if (!buyer) throw new Error("Brak danych nabywcy (Podmiot2)");
  const fa = node(invoice, "Fa");
  if (!fa) throw new Error("Brak danych faktury (Fa)");

  const rows = nodes(fa, "FaWiersz");
  const payment = node(fa, "Platnosc");
  const issueDate = text(fa, "P_1");
  const dueDates = nodes(payment, "TerminPlatnosci")
    .map((term) => text(term, "Termin"))
    .filter(Boolean)
    .sort();

  return {
    schemaVersion: Number(
      text(node(invoice, "Naglowek"), "WariantFormularza") || 2,
    ),
    invoiceNumber: text(fa, "P_2"),
    issueDate,
    saleDate: text(fa, "P_6") || issueDate,
    dueDate: dueDates[0],
    dueDates,
    currency: text(fa, "KodWaluty") || "PLN",
    seller: extractParty(seller),
    buyer: extractParty(buyer),
    lineItems: rows.map(parseLineItem),
    ...readAmounts(fa, rows),
    bankAccountNumber:
      nodes(payment, "RachunekBankowy")
        .map((account) => text(account, "NrRB"))
        .find(Boolean),
  };
}

/** Rozpoznaje rodzaj pliku. Błędy w treści faktury zgłasza dopiero `parseKSeFXml`. */
export function isKSeFXml(content: string): boolean {
  try {
    parseInvoiceRoot(content);
    return true;
  } catch {
    return false;
  }
}
