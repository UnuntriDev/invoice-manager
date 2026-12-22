import { readFileSync } from "fs";
import path from "path";
import { parseKSeFXml, isKSeFXml } from "@/lib/ksef/xml-parser";

const sampleXml = readFileSync(
  path.join(__dirname, "../../docs/sample-fa3.xml"),
  "utf-8"
);

describe("isKSeFXml", () => {
  it("detects valid KSeF XML", () => {
    expect(isKSeFXml(sampleXml)).toBe(true);
  });

  it("rejects plain text", () => {
    expect(isKSeFXml("just some text")).toBe(false);
  });

  it("rejects partial XML without Faktura", () => {
    expect(isKSeFXml("<root><data>test</data></root>")).toBe(false);
  });
});

describe("parseKSeFXml", () => {
  it("parses invoice number", () => {
    const result = parseKSeFXml(sampleXml);
    expect(result.invoiceNumber).toBe("FV/2026/07/001");
  });

  it("parses seller data", () => {
    const result = parseKSeFXml(sampleXml);
    expect(result.seller.nip).toBe("5213000009");
    expect(result.seller.name).toBe("PackPol Sp. z o.o.");
  });

  it("parses buyer data", () => {
    const result = parseKSeFXml(sampleXml);
    expect(result.buyer.nip).toBe("9876543210");
    expect(result.buyer.name).toBe("Gumijagoda Sp. z o.o.");
  });

  it("parses dates", () => {
    const result = parseKSeFXml(sampleXml);
    expect(result.issueDate).toBe("2026-07-10");
    expect(result.saleDate).toBe("2026-07-10");
    expect(result.dueDate).toBe("2026-08-09");
  });

  it("parses line items", () => {
    const result = parseKSeFXml(sampleXml);
    expect(result.lineItems).toHaveLength(3);
    expect(result.lineItems[0].description).toContain("Opakowania kartonowe");
    expect(result.lineItems[0].quantity).toBe(5);
    expect(result.lineItems[0].unitPriceNet).toBe("1200.00");
    expect(result.lineItems[0].amountNet).toBe("6000.00");
  });

  it("reads amounts from the fields the official schema puts directly in Fa", () => {
    const result = parseKSeFXml(sampleXml);
    expect(result.amountNet).toBe("12500.00");
    expect(result.amountVat).toBe("2875.00");
    expect(result.amountGross).toBe("15375.00");
  });

  it("parses bank account", () => {
    const result = parseKSeFXml(sampleXml);
    expect(result.bankAccountNumber).toBe("61109010140000071219812874");
  });

  it("parses schema version", () => {
    const result = parseKSeFXml(sampleXml);
    expect(result.schemaVersion).toBe(3);
  });

  it("parses currency", () => {
    const result = parseKSeFXml(sampleXml);
    expect(result.currency).toBe("PLN");
  });

  it("throws on invalid XML", () => {
    expect(() => parseKSeFXml("<root>no faktura</root>")).toThrow("brak elementu głównego");
  });

  it("throws on missing seller", () => {
    const xml = '<?xml version="1.0"?><Faktura><Naglowek/></Faktura>';
    expect(() => parseKSeFXml(xml)).toThrow("Podmiot1");
  });

  it("parses the FA(2) variant with namespaces", () => {
    const fa2 = sampleXml
      .replace("FA (3)", "FA (2)")
      .replace("<WariantFormularza>3", "<WariantFormularza>2")
      .replace("2025/06/25/13775", "2023/06/29/12648");

    expect(parseKSeFXml(fa2)).toMatchObject({
      schemaVersion: 2,
      invoiceNumber: "FV/2026/07/001",
    });
  });

  it.each([
    ["DTD", '<!DOCTYPE Faktura [<!ELEMENT Faktura ANY>]>'],
    ["entity", '<!DOCTYPE Faktura [<!ENTITY bomb "1234567890">]>'],
  ])("rejects XML containing %s declarations", (_label, declaration) => {
    const unsafe = sampleXml.replace(
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<?xml version="1.0" encoding="UTF-8"?>${declaration}`,
    );

    expect(() => parseKSeFXml(unsafe)).toThrow(
      "Deklaracje DTD i encje XML nie są dozwolone",
    );
    expect(isKSeFXml(unsafe)).toBe(false);
  });
});

describe("invoices that differ from the plain domestic case", () => {
  function withAmounts(fields: string) {
    return sampleXml.replace(
      /<P_13_1>[\s\S]*<\/P_15>/,
      fields,
    );
  }

  it("adds up every tax base, including exempt and zero-rated sales", () => {
    const result = parseKSeFXml(
      withAmounts(
        `<P_13_1>100.00</P_13_1><P_14_1>23.00</P_14_1>
         <P_13_2>50.00</P_13_2><P_14_2>4.00</P_14_2>
         <P_13_6_1>10.00</P_13_6_1><P_13_7>7.00</P_13_7><P_15>194.00</P_15>`,
      ),
    );

    expect(result).toMatchObject({
      amountNet: "167.00",
      amountVat: "27.00",
      amountGross: "194.00",
    });
  });

  it("keeps negative amounts of a correction", () => {
    const result = parseKSeFXml(
      withAmounts(
        "<P_13_1>-100.00</P_13_1><P_14_1>-23.00</P_14_1><P_15>-123.00</P_15>",
      ),
    );

    expect(result.amountGross).toBe("-123.00");
  });

  it.each([
    ["P_15 is missing", "<P_13_1>100.00</P_13_1>", "P_15"],
    [
      "the amounts do not add up",
      "<P_13_1>100.00</P_13_1><P_14_1>23.00</P_14_1><P_15>999.00</P_15>",
      "nie sumują się",
    ],
  ])("refuses the file instead of storing wrong amounts when %s", (_name, fields, message) => {
    expect(() => parseKSeFXml(withAmounts(fields))).toThrow(message);
  });

  it("keeps text exactly as issued", () => {
    const result = parseKSeFXml(
      sampleXml
        .replace("FV/2026/07/001", "1.10")
        .replace("PackPol Sp. z o.o.", "Kowalski &amp; Syn &#8222;Dom&#8221;"),
    );

    expect(result.invoiceNumber).toBe("1.10");
    expect(result.seller.name).toBe("Kowalski & Syn „Dom”");
  });

  it("accepts a rate symbol and a unit price finer than a grosz", () => {
    const [item] = parseKSeFXml(
      sampleXml
        .replace("<P_9A>1200.00</P_9A>", "<P_9A>0.3517</P_9A>")
        .replace("<P_12>23</P_12>", "<P_12>zw</P_12>"),
    ).lineItems;

    expect(item).toMatchObject({ unitPriceNet: "0.3517", vatRate: "zw" });
  });

  it("uses the earliest of several due dates and keeps the rest", () => {
    const result = parseKSeFXml(
      sampleXml.replace(
        "<TerminPlatnosci>",
        "<TerminPlatnosci><Termin>2026-09-09</Termin></TerminPlatnosci><TerminPlatnosci>",
      ),
    );

    expect(result.dueDate).toBe("2026-08-09");
    expect(result.dueDates).toEqual(["2026-08-09", "2026-09-09"]);
  });
});
