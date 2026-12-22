import type {
  IKSeFClient,
  KSeFInvoice,
} from "@/lib/ksef/ksef-client.interface";

const mockDocumentTypeFindFirst = jest.fn();
const mockContractorUpsert = jest.fn();
const mockDocumentCreateMany = jest.fn();

const mockCategorizationRuleFindMany = jest.fn();
const mockRejectedFindMany = jest.fn();

const mockTransactionClient = {
  documentType: { findFirst: mockDocumentTypeFindFirst },
  contractor: { upsert: mockContractorUpsert },
  document: { createMany: mockDocumentCreateMany },
  categorizationRule: { findMany: mockCategorizationRuleFindMany },
  rejectedKSeFInvoice: { findMany: mockRejectedFindMany },
};

const mockTransaction = jest.fn();

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    $transaction: mockTransaction,
  },
}));

import {
  fetchFromKSeF,
  importKSeFBatch,
  KSEF_IMPORT_CHUNK_SIZE,
} from "@/lib/services/ksef.service";

const params = {
  dateFrom: "2026-07-01",
  dateTo: "2026-07-31",
  type: "COST" as const,
};

function invoice(overrides: Partial<KSeFInvoice> = {}): KSeFInvoice {
  return {
    ksefNumber: "1234567890-01-100001",
    invoiceNumber: "FV/2026/07/001",
    issueDate: "2026-07-10",
    saleDate: "2026-07-10",
    dueDate: "2026-08-09",
    currency: "PLN",
    seller: {
      nip: "5213000009",
      name: "PackPol Sp. z o.o.",
      address: "Warszawa",
    },
    buyer: {
      nip: "9876543210",
      name: "Gumijagoda Sp. z o.o.",
      address: "Zakopane",
    },
    lineItems: [
      {
        lineNumber: 1,
        description: "Opakowania",
        unit: "szt",
        quantity: 10,
        unitPriceNet: "100.00",
        amountNet: "1000.00",
        vatRate: "23",
      },
    ],
    amountNet: "1000.00",
    amountVat: "230.00",
    amountGross: "1230.00",
    xmlContent: "<Faktura />",
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();

  mockCategorizationRuleFindMany.mockResolvedValue([]);
  mockRejectedFindMany.mockResolvedValue([]);
  mockDocumentTypeFindFirst.mockResolvedValue({
    id: "cost-type",
    direction: "PAYABLE",
  });
  mockContractorUpsert.mockImplementation(
    async ({ where }: { where: { nip: string } }) => ({
      id: `contractor-${where.nip}`,
      defaultCategoryId: null,
    })
  );
  mockDocumentCreateMany.mockImplementation(
    async ({ data }: { data: unknown[] }) => ({ count: data.length })
  );
  mockTransaction.mockImplementation(
    async (
      callback: (tx: typeof mockTransactionClient) => Promise<unknown>
    ) => callback(mockTransactionClient)
  );
});

describe("importKSeFBatch", () => {
  it("imports the complete batch in one transaction", async () => {
    const batch = [
      invoice(),
      invoice({
        ksefNumber: "1234567890-01-100002",
        invoiceNumber: "FV/2026/07/002",
        seller: { nip: "5261040828", name: "CukroPol S.A." },
      }),
    ];

    const result = await importKSeFBatch(batch, params);

    expect(result).toEqual({
      success: true,
      total: 2,
      imported: 2,
      skipped: 0,
      rejected: 0,
    });
    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(mockDocumentCreateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ ksefNumber: "1234567890-01-100001" }),
          expect.objectContaining({ ksefNumber: "1234567890-01-100002" }),
        ]),
        skipDuplicates: true,
      })
    );
  });

  it("does not bring back an invoice rejected in the buffer", async () => {
    mockRejectedFindMany.mockResolvedValue([{ ksefNumber: "rejected" }]);

    const result = await importKSeFBatch(
      [
        invoice({ ksefNumber: "rejected", invoiceNumber: "FV/1" }),
        invoice({ ksefNumber: "new", invoiceNumber: "FV/2" }),
      ],
      params,
    );

    expect(result).toMatchObject({ imported: 1, skipped: 1 });
    expect(mockDocumentCreateMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({ ksefNumber: "new" }),
    ]);
  });

  it("categorizes an invoice by the name of an item on it", async () => {
    mockCategorizationRuleFindMany.mockResolvedValue([
      {
        pattern: "opakowania",
        matchField: "description",
        categoryId: "packaging",
        priority: 0,
        isActive: true,
      },
    ]);

    await importKSeFBatch([invoice()], params);

    expect(mockDocumentCreateMany.mock.calls[0][0].data[0]).toMatchObject({
      categoryId: "packaging",
      direction: "PAYABLE",
    });
  });

  it("rolls back staged writes when one batch element causes a database error", async () => {
    const committedContractors: string[] = [];
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);

    mockTransaction.mockImplementation(
      async (
        callback: (tx: typeof mockTransactionClient) => Promise<unknown>
      ) => {
        const stagedContractors: string[] = [];
        mockContractorUpsert.mockImplementation(
          async ({ where }: { where: { nip: string } }) => {
            stagedContractors.push(where.nip);
            return {
              id: `contractor-${where.nip}`,
              defaultCategoryId: null,
            };
          }
        );
        mockDocumentCreateMany.mockImplementation(
          async ({ data }: { data: Array<{ ksefNumber: string }> }) => {
            for (const row of data) {
              if (row.ksefNumber === "KSEF-FAIL") {
                throw new Error("database rejected one element");
              }
            }
            return { count: data.length };
          }
        );

        const result = await callback(mockTransactionClient);
        committedContractors.push(...stagedContractors);
        return result;
      }
    );

    const result = await importKSeFBatch(
      [
        invoice(),
        invoice({
          ksefNumber: "KSEF-FAIL",
          invoiceNumber: "FV/2026/07/002",
          seller: { nip: "5261040828", name: "CukroPol S.A." },
        }),
      ],
      params
    );

    expect(result).toEqual({
      success: false,
      error:
        "Nie udało się zapisać dokumentów z KSeF. Żadne dane nie zostały zapisane.",
    });
    expect(committedContractors).toEqual([]);
    consoleError.mockRestore();
  });

  it("is idempotent when the same documents are imported again", async () => {
    const persistedKeys = new Set<string>();
    mockDocumentCreateMany.mockImplementation(
      async (
        { data }: { data: Array<{ ksefNumber: string; invoiceNumber: string }> }
      ) => {
        let count = 0;
        for (const row of data) {
          const key = `${row.ksefNumber}:${row.invoiceNumber}`;
          if (!persistedKeys.has(key)) {
            persistedKeys.add(key);
            count++;
          }
        }
        return { count };
      }
    );

    const batch = [invoice()];
    const first = await importKSeFBatch(batch, params);
    const second = await importKSeFBatch(batch, params);

    expect(first).toEqual({
      success: true,
      total: 1,
      imported: 1,
      skipped: 0,
      rejected: 0,
    });
    expect(second).toEqual({
      success: true,
      total: 1,
      imported: 0,
      skipped: 1,
      rejected: 0,
    });
  });

  it("keeps concurrent imports free of duplicate documents", async () => {
    const persistedKsefNumbers = new Set<string>();
    mockDocumentCreateMany.mockImplementation(
      async ({ data }: { data: Array<{ ksefNumber: string }> }) => {
        await Promise.resolve();
        let count = 0;
        for (const row of data) {
          if (!persistedKsefNumbers.has(row.ksefNumber)) {
            persistedKsefNumbers.add(row.ksefNumber);
            count += 1;
          }
        }
        return { count };
      },
    );

    const [first, second] = await Promise.all([
      importKSeFBatch([invoice()], params),
      importKSeFBatch([invoice()], params),
    ]);

    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
    expect(
      [first, second].reduce(
        (sum, result) => sum + (result.success ? result.imported : 0),
        0,
      ),
    ).toBe(1);
    expect(persistedKsefNumbers.size).toBe(1);
  });

  it("skips duplicates inside one batch before creating related records", async () => {
    const duplicateKsefNumber = invoice({ invoiceNumber: "IGNORED-KSEF-DUPLICATE" });
    const duplicateBusinessKey = invoice({
      ksefNumber: "1234567890-01-999999",
    });

    const result = await importKSeFBatch(
      [invoice(), duplicateKsefNumber, duplicateBusinessKey],
      params
    );

    expect(result).toEqual({
      success: true,
      total: 3,
      imported: 1,
      skipped: 2,
      rejected: 0,
    });
    expect(mockContractorUpsert).toHaveBeenCalledTimes(1);
    expect(mockDocumentCreateMany.mock.calls[0][0].data).toHaveLength(1);
  });

  it("fails without opening a transaction when every invoice is invalid", async () => {
    const consoleWarn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const invalidInvoice = invoice({ ksefNumber: "" });

    const result = await importKSeFBatch([invalidInvoice], params);

    expect(result).toEqual({
      success: false,
      error: "KSeF zwrócił nieprawidłowe dane: Numer KSeF jest wymagany",
    });
    expect(mockTransaction).not.toHaveBeenCalled();
    consoleWarn.mockRestore();
  });

  it("imports the valid invoices and reports the rejected ones", async () => {
    const consoleWarn = jest.spyOn(console, "warn").mockImplementation(() => undefined);

    const result = await importKSeFBatch(
      [
        invoice(),
        invoice({
          ksefNumber: "1234567890-01-100002",
          invoiceNumber: "FV/2026/07/002",
          seller: { nip: "1234567890", name: "Zły NIP Sp. z o.o." },
        }),
        invoice({
          ksefNumber: "1234567890-01-100003",
          invoiceNumber: "FV/2026/07/003",
          seller: { nip: "5261040828", name: "CukroPol S.A." },
        }),
      ],
      params
    );

    expect(result).toEqual({
      success: true,
      total: 3,
      imported: 2,
      skipped: 0,
      rejected: 1,
    });
    expect(mockDocumentCreateMany.mock.calls[0][0].data).toHaveLength(2);
    expect(consoleWarn).toHaveBeenCalledWith(
      "[KSeF] Pominięto faktury odrzucone przez walidację",
      expect.objectContaining({
        rejected: [
          { reference: "1234567890-01-100002", message: "Nieprawidłowy NIP" },
        ],
      })
    );
    consoleWarn.mockRestore();
  });

  it("splits a batch larger than the chunk size into separate transactions", async () => {
    const size = KSEF_IMPORT_CHUNK_SIZE + 5;
    const batch = Array.from({ length: size }, (_, index) =>
      invoice({
        ksefNumber: `1234567890-01-${String(index).padStart(6, "0")}`,
        invoiceNumber: `FV/2026/07/${String(index).padStart(3, "0")}`,
      })
    );

    const result = await importKSeFBatch(batch, params);

    expect(result).toEqual({
      success: true,
      total: size,
      imported: size,
      skipped: 0,
      rejected: 0,
    });
    expect(mockTransaction).toHaveBeenCalledTimes(2);
    expect(mockDocumentCreateMany.mock.calls[0][0].data).toHaveLength(
      KSEF_IMPORT_CHUNK_SIZE
    );
    expect(mockDocumentCreateMany.mock.calls[1][0].data).toHaveLength(5);
  });

  it("keeps committed chunks when a later chunk fails", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const size = KSEF_IMPORT_CHUNK_SIZE + 5;
    const batch = Array.from({ length: size }, (_, index) =>
      invoice({
        ksefNumber: `1234567890-01-${String(index).padStart(6, "0")}`,
        invoiceNumber: `FV/2026/07/${String(index).padStart(3, "0")}`,
      })
    );
    mockDocumentCreateMany
      .mockImplementationOnce(async ({ data }: { data: unknown[] }) => ({
        count: data.length,
      }))
      .mockImplementationOnce(async () => {
        throw new Error("database rejected the second chunk");
      });

    const result = await importKSeFBatch(batch, params);

    expect(result).toEqual({
      success: false,
      error: `Import z KSeF przerwany po zapisaniu ${KSEF_IMPORT_CHUNK_SIZE} z ${size} dokumentów. Pozostałe zostaną pobrane przy kolejnym uruchomieniu.`,
    });
    expect(mockTransaction).toHaveBeenCalledTimes(2);
    consoleError.mockRestore();
  });
});

describe("fetchFromKSeF", () => {
  it("returns the required error shape when the KSeF client fails", async () => {
    const client: IKSeFClient = {
      authenticate: jest.fn(),
      isAuthenticated: jest.fn(() => false),
      fetchInvoices: jest.fn().mockRejectedValue(new Error("network unavailable")),
    };
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await fetchFromKSeF(params, client);

    expect(result).toEqual({
      success: false,
      error: "Nie udało się połączyć z KSeF. Spróbuj ponownie.",
    });
    consoleError.mockRestore();
  });
});
