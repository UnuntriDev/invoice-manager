import prisma from "@/lib/prisma";
import { createKSeFClient } from "@/lib/ksef/ksef-mock.client";
import type {
  IKSeFClient,
  KSeFFetchParams,
  KSeFInvoice,
  KSeFParty,
} from "@/lib/ksef/ksef-client.interface";
import { ksefInvoiceSchema } from "@/lib/validators/schemas";
import { parseMoney } from "@/lib/money";
import { matchCategorizationRule } from "@/lib/category-rules";

/**
 * Import idzie porcjami, każda w osobnej transakcji. Szeroki zakres dat nie
 * tworzy wtedy jednej transakcji, której Postgres nie domknie w limicie czasu,
 * a częściowy postęp zostaje zapisany zamiast przepadać w całości.
 */
export const KSEF_IMPORT_CHUNK_SIZE = 200;

export type KSeFImportResult =
  | {
      success: true;
      total: number;
      imported: number;
      skipped: number;
      /** Faktury odrzucone przez walidację; reszta paczki jest importowana. */
      rejected: number;
    }
  | {
      success: false;
      error: string;
    };

class MissingDocumentTypeError extends Error {}

interface RejectedInvoice {
  reference: string;
  message: string;
}

function failure(error: string): KSeFImportResult {
  return { success: false, error };
}

function getCounterparty(invoice: KSeFInvoice, isCost: boolean): KSeFParty {
  return isCost ? invoice.seller : invoice.buyer;
}

/**
 * Waliduje każdą fakturę osobno. Odrzucenie całej paczki przez jeden wadliwy
 * rekord blokowałoby import na stałe: harmonogram nie przesuwa `lastRunAt` po
 * błędzie, więc ten sam rekord wracałby przy każdym kolejnym uruchomieniu.
 */
function validateInvoices(invoices: KSeFInvoice[]): {
  valid: KSeFInvoice[];
  rejected: RejectedInvoice[];
} {
  const valid: KSeFInvoice[] = [];
  const rejected: RejectedInvoice[] = [];

  invoices.forEach((invoice, index) => {
    const parsed = ksefInvoiceSchema.safeParse(invoice);
    if (parsed.success) {
      valid.push(parsed.data);
      return;
    }

    rejected.push({
      reference:
        invoice?.ksefNumber ||
        invoice?.invoiceNumber ||
        `pozycja ${index + 1}`,
      message: parsed.error.issues[0]?.message ?? "Nieprawidłowe dane faktury",
    });
  });

  return { valid, rejected };
}

function chunkInvoices(invoices: KSeFInvoice[], size: number): KSeFInvoice[][] {
  const chunks: KSeFInvoice[][] = [];
  for (let index = 0; index < invoices.length; index += size) {
    chunks.push(invoices.slice(index, index + size));
  }
  return chunks;
}

function removeBatchDuplicates(invoices: KSeFInvoice[], isCost: boolean) {
  const seenKsefNumbers = new Set<string>();
  const seenBusinessKeys = new Set<string>();
  const uniqueInvoices: KSeFInvoice[] = [];

  for (const invoice of invoices) {
    const counterparty = getCounterparty(invoice, isCost);
    const businessKey = JSON.stringify([invoice.invoiceNumber, counterparty.nip]);

    // Deduplikacja: ksefNumber (główny) + invoiceNumber+NIP (biznesowy)
    if (
      seenKsefNumbers.has(invoice.ksefNumber) ||
      seenBusinessKeys.has(businessKey)
    ) {
      continue;
    }

    seenKsefNumbers.add(invoice.ksefNumber);
    seenBusinessKeys.add(businessKey);
    uniqueInvoices.push(invoice);
  }

  return uniqueInvoices;
}

async function importInvoiceChunk(
  chunk: KSeFInvoice[],
  isCost: boolean
): Promise<number> {
  return prisma.$transaction(
    async (tx) => {
      const rejected = await tx.rejectedKSeFInvoice.findMany({
        where: { ksefNumber: { in: chunk.map((invoice) => invoice.ksefNumber) } },
      });
      const rejectedNumbers = new Set(rejected.map((row) => row.ksefNumber));
      const invoices = chunk.filter(
        (invoice) => !rejectedNumbers.has(invoice.ksefNumber)
      );

      const docType = await tx.documentType.findFirst({
        where: {
          direction: isCost ? "PAYABLE" : "RECEIVABLE",
          isSystem: true,
        },
      });

      if (!docType) {
        throw new MissingDocumentTypeError(
          `Brak systemowego typu dokumentu dla faktur ${
            isCost ? "kosztowych" : "sprzedażowych"
          }`
        );
      }

      const contractorsByNip = new Map<string, { id: string; defaultCategoryId: string | null }>();

      for (const invoice of invoices) {
        const counterparty = getCounterparty(invoice, isCost);
        if (contractorsByNip.has(counterparty.nip)) {
          continue;
        }

        const contractor = await tx.contractor.upsert({
          where: { nip: counterparty.nip },
          update: {},
          create: {
            name: counterparty.name,
            nip: counterparty.nip,
            address: counterparty.address,
          },
          select: { id: true, defaultCategoryId: true },
        });

        contractorsByNip.set(counterparty.nip, contractor);
      }

      // Reguły słów kluczowych pobrane raz na porcję; działają tylko dla
      // kontrahentów bez domyślnej kategorii.
      const rules = await tx.categorizationRule.findMany({
        where: { isActive: true },
      });

      const documents = invoices.map((invoice) => {
        const counterparty = getCounterparty(invoice, isCost);
        const contractor = contractorsByNip.get(counterparty.nip);

        if (!contractor) {
          throw new Error(`Nie znaleziono kontrahenta o NIP ${counterparty.nip}`);
        }

        return {
          invoiceNumber: invoice.invoiceNumber,
          documentTypeId: docType.id,
          contractorId: contractor.id,
          issueDate: new Date(`${invoice.issueDate}T00:00:00.000Z`),
          dueDate: new Date(`${invoice.dueDate}T00:00:00.000Z`),
          amountNet: parseMoney(invoice.amountNet),
          amountVat: parseMoney(invoice.amountVat),
          amountGross: parseMoney(invoice.amountGross),
          currency: invoice.currency,
          bankAccountNumber: invoice.bankAccountNumber,
          categoryId:
            contractor.defaultCategoryId ??
            matchCategorizationRule(rules, {
              contractorName: counterparty.name,
              invoiceNumber: invoice.invoiceNumber,
            }),
          source: "KSEF" as const,
          ksefNumber: invoice.ksefNumber,
          status: "BUFFER" as const,
          xmlData: { xmlContent: invoice.xmlContent },
        };
      });

      // ON CONFLICT DO NOTHING (ksefNumber + klucz biznesowy)
      const created = await tx.document.createMany({
        data: documents,
        skipDuplicates: true,
      });

      return created.count;
    },
    { maxWait: 10_000, timeout: 30_000 }
  );
}

export async function importKSeFBatch(
  invoices: KSeFInvoice[],
  params: KSeFFetchParams
): Promise<KSeFImportResult> {
  const total = invoices.length;
  const { valid, rejected } = validateInvoices(invoices);

  if (rejected.length > 0) {
    console.warn("[KSeF] Pominięto faktury odrzucone przez walidację", {
      type: params.type,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      rejected,
    });
  }

  if (valid.length === 0) {
    if (rejected.length > 0) {
      return failure(`KSeF zwrócił nieprawidłowe dane: ${rejected[0].message}`);
    }
    return { success: true, total, imported: 0, skipped: 0, rejected: 0 };
  }

  const isCost = params.type === "COST";
  const uniqueInvoices = removeBatchDuplicates(valid, isCost);

  let imported = 0;
  let committedChunks = 0;

  for (const chunk of chunkInvoices(uniqueInvoices, KSEF_IMPORT_CHUNK_SIZE)) {
    try {
      imported += await importInvoiceChunk(chunk, isCost);
      committedChunks += 1;
    } catch (error) {
      if (error instanceof MissingDocumentTypeError) {
        return failure(error.message);
      }

      console.error("[KSeF] Batch import transaction failed:", error);
      // Zapisane porcje zostają. Harmonogram nie przesuwa `lastRunAt` po
      // błędzie, a import jest idempotentny, więc reszta dojdzie przy kolejnym
      // uruchomieniu bez tworzenia duplikatów.
      return failure(
        committedChunks === 0
          ? "Nie udało się zapisać dokumentów z KSeF. Żadne dane nie zostały zapisane."
          : `Import z KSeF przerwany po zapisaniu ${imported} z ${uniqueInvoices.length} dokumentów. Pozostałe zostaną pobrane przy kolejnym uruchomieniu.`
      );
    }
  }

  return {
    success: true,
    total,
    imported,
    skipped: total - rejected.length - imported,
    rejected: rejected.length,
  };
}

export async function fetchFromKSeF(
  params: KSeFFetchParams,
  client: IKSeFClient = createKSeFClient()
): Promise<KSeFImportResult> {
  let invoices: KSeFInvoice[];

  try {
    invoices = await client.fetchInvoices(params);
  } catch (error) {
    console.error("[KSeF] Fetch failed:", error);
    return failure("Nie udało się połączyć z KSeF. Spróbuj ponownie.");
  }

  return importKSeFBatch(invoices, params);
}
