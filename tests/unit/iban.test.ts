import {
  formatBankAccountInput,
  importableBankAccount,
  validateBankAccount,
} from "@/lib/validators/iban";

describe("validateBankAccount", () => {
  it("accepts valid NRB (26 digits)", () => {
    expect(validateBankAccount("61109010140000071219812874")).toEqual({ valid: true });
  });

  it("accepts valid IBAN with PL prefix", () => {
    expect(validateBankAccount("PL61109010140000071219812874")).toEqual({ valid: true });
  });

  it("accepts account with spaces", () => {
    expect(validateBankAccount("61 1090 1014 0000 0712 1981 2874")).toEqual({ valid: true });
  });

  it("rejects too short account", () => {
    const result = validateBankAccount("12345");
    expect(result.valid).toBe(false);
    expect(result.error).toContain("26 cyfr");
  });

  it("rejects account with invalid checksum", () => {
    const result = validateBankAccount("11109010140000071219812874");
    expect(result.valid).toBe(false);
    expect(result.error).toContain("suma kontrolna");
  });

  it("rejects empty string", () => {
    const result = validateBankAccount("");
    expect(result.valid).toBe(false);
  });

  it("handles lowercase PL prefix", () => {
    expect(validateBankAccount("pl61109010140000071219812874")).toEqual({ valid: true });
  });
});

describe("foreign accounts", () => {
  it("accepts a foreign IBAN and still checks its checksum", () => {
    expect(validateBankAccount("DE89 3704 0044 0532 0130 00")).toEqual({ valid: true });
    expect(validateBankAccount("DE88370400440532013000").valid).toBe(false);
  });

  it("drops an account outside the IBAN format instead of failing", () => {
    expect(importableBankAccount("US-123456789012")).toBeNull();
    expect(importableBankAccount("PL61109010140000071219812874")).toBe(
      "61109010140000071219812874",
    );
  });

  it("keeps the country code while typing", () => {
    expect(formatBankAccountInput("d")).toBe("D");
    expect(formatBankAccountInput("de89370400440532013000")).toBe(
      "DE89 3704 0044 0532 0130 00",
    );
    expect(formatBankAccountInput("61109010140000071219812874")).toBe(
      "61 1090 1014 0000 0712 1981 2874",
    );
  });
});
