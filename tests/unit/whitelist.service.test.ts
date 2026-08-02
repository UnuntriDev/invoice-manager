type WhitelistModule = typeof import("@/lib/services/whitelist.service");

const mockFetch = jest.fn();
global.fetch = mockFetch as unknown as typeof fetch;

function jsonResponse(body: unknown, ok = true) {
  return { ok, json: () => Promise.resolve(body) };
}

describe("whitelist.service", () => {
  let whitelist: WhitelistModule;

  beforeEach(async () => {
    mockFetch.mockReset();
    // Cache i dzienny budżet żyją w module, więc każdy test dostaje świeżą
    // instancję zamiast resetu wystawionego wyłącznie dla testów.
    jest.resetModules();
    whitelist = await import("@/lib/services/whitelist.service");
  });

  describe("lookupNip", () => {
    it("mapuje dane podmiotu z odpowiedzi API", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({
          result: {
            subject: {
              name: "CukroPol S.A.",
              workingAddress: "ul. Słodka 1, 00-001 Warszawa",
              accountNumbers: ["12345678901234567890123456"],
              statusVat: "Czynny",
            },
          },
        }),
      );

      const subject = await whitelist.lookupNip("5260250274");

      expect(subject).toEqual({
        name: "CukroPol S.A.",
        address: "ul. Słodka 1, 00-001 Warszawa",
        accountNumbers: ["12345678901234567890123456"],
        statusVat: "Czynny",
      });
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringMatching(
          /^https:\/\/wl-api\.mf\.gov\.pl\/api\/search\/nip\/5260250274\?date=\d{4}-\d{2}-\d{2}$/,
        ),
        expect.any(Object),
      );
    });

    it("używa residenceAddress, gdy brak workingAddress", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({
          result: {
            subject: { name: "Jan Kowalski", residenceAddress: "ul. Polna 2" },
          },
        }),
      );

      const subject = await whitelist.lookupNip("5260250274");
      expect(subject.address).toBe("ul. Polna 2");
      expect(subject.accountNumbers).toEqual([]);
    });

    it("rzuca not-found, gdy podmiot nie istnieje w wykazie", async () => {
      mockFetch.mockResolvedValue(jsonResponse({ result: { subject: null } }));

      await expect(whitelist.lookupNip("5260250274")).rejects.toMatchObject({
        name: "WhitelistApiError",
        kind: "not-found",
      });
    });

    it("rzuca unavailable przy odpowiedzi HTTP z błędem (np. limit dzienny)", async () => {
      mockFetch.mockResolvedValue(jsonResponse({}, false));

      await expect(whitelist.lookupNip("5260250274")).rejects.toMatchObject({
        kind: "unavailable",
      });
    });

    it("rzuca unavailable przy błędzie sieci", async () => {
      mockFetch.mockRejectedValue(new Error("network down"));

      await expect(whitelist.lookupNip("5260250274")).rejects.toBeInstanceOf(
        whitelist.WhitelistApiError,
      );
    });
  });

  describe("checkBankAccount", () => {
    it("zwraca assigned=true dla odpowiedzi TAK", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({
          result: { accountAssigned: "TAK", requestId: "abc-123" },
        }),
      );

      const result = await whitelist.checkBankAccount(
        "5260250274",
        "12345678901234567890123456",
      );

      expect(result).toEqual({ assigned: true, requestId: "abc-123" });
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining(
          "/check/nip/5260250274/bank-account/12345678901234567890123456?date=",
        ),
        expect.any(Object),
      );
    });

    it("zwraca assigned=false dla odpowiedzi NIE", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({ result: { accountAssigned: "NIE", requestId: "x" } }),
      );

      const result = await whitelist.checkBankAccount(
        "5260250274",
        "12345678901234567890123456",
      );
      expect(result.assigned).toBe(false);
    });
  });

  describe("oszczędzanie dziennego limitu MF", () => {
    it("odpytuje MF raz na ten sam NIP i oddaje kolejne wyniki z cache", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({ result: { subject: { name: "CukroPol S.A." } } }),
      );

      const first = await whitelist.lookupNip("5260250274");
      const second = await whitelist.lookupNip("5260250274");

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(second).toEqual(first);
    });

    it("nie cache'uje odpowiedzi błędnych", async () => {
      mockFetch
        .mockResolvedValueOnce(jsonResponse({}, false))
        .mockResolvedValueOnce(
          jsonResponse({ result: { subject: { name: "CukroPol S.A." } } }),
        );

      await expect(whitelist.lookupNip("5260250274")).rejects.toMatchObject({
        kind: "unavailable",
      });
      await expect(whitelist.lookupNip("5260250274")).resolves.toMatchObject({
        name: "CukroPol S.A.",
      });
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("cache'uje brak podmiotu, żeby nie powtarzać zapytania", async () => {
      mockFetch.mockResolvedValue(jsonResponse({ result: { subject: null } }));

      await expect(whitelist.lookupNip("5260250274")).rejects.toMatchObject({
        kind: "not-found",
      });
      await expect(whitelist.lookupNip("5260250274")).rejects.toMatchObject({
        kind: "not-found",
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("przestaje odpytywać MF po wyczerpaniu dziennego budżetu", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({ result: { subject: { name: "Podmiot" } } }),
      );

      // Każdy NIP to inny klucz cache, więc każde wywołanie sięga do MF.
      for (let index = 0; index < 80; index++) {
        await whitelist.lookupNip(String(index).padStart(10, "0"));
      }
      const callsBefore = mockFetch.mock.calls.length;

      await expect(whitelist.lookupNip("9999999999")).rejects.toMatchObject({
        kind: "unavailable",
      });
      expect(mockFetch).toHaveBeenCalledTimes(callsBefore);
    });
  });
});
