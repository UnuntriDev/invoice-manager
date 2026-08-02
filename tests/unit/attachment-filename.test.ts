import {
  contentDispositionAttachment,
  sanitizeUploadFileName,
} from "@/lib/storage/attachment-filename";

describe("sanitizeUploadFileName", () => {
  it("keeps a readable name and normalizes the extension", () => {
    expect(sanitizeUploadFileName("Faktura 07-2026.pdf", ".pdf")).toBe(
      "Faktura 07-2026.pdf",
    );
    expect(sanitizeUploadFileName("Faktura 07-2026.PDF", ".pdf")).toBe(
      "Faktura 07-2026.pdf",
    );
  });

  it("keeps Polish characters", () => {
    expect(sanitizeUploadFileName("Załącznik księgowy.pdf", ".pdf")).toBe(
      "Załącznik księgowy.pdf",
    );
  });

  it("strips directory components from the declared name", () => {
    expect(sanitizeUploadFileName("../../etc/passwd.xml", ".xml")).toBe(
      "passwd.xml",
    );
    expect(sanitizeUploadFileName("C:\\Users\\a\\faktura.xml", ".xml")).toBe(
      "faktura.xml",
    );
  });

  it("removes control characters and quotes that would break the response header", () => {
    expect(sanitizeUploadFileName('fak"tura\r\n.pdf', ".pdf")).toBe(
      "faktura.pdf",
    );
  });

  it("returns null when nothing usable remains", () => {
    expect(sanitizeUploadFileName("", ".pdf")).toBeNull();
    expect(sanitizeUploadFileName("...", ".pdf")).toBeNull();
    expect(sanitizeUploadFileName("///", ".pdf")).toBeNull();
    expect(sanitizeUploadFileName(undefined, ".pdf")).toBeNull();
  });

  it("caps the length of an absurdly long name", () => {
    const name = sanitizeUploadFileName(`${"a".repeat(500)}.pdf`, ".pdf");

    expect(name).not.toBeNull();
    expect(name!.length).toBeLessThanOrEqual(120);
    expect(name!.endsWith(".pdf")).toBe(true);
  });
});

describe("contentDispositionAttachment", () => {
  it("forces a download and encodes non-ASCII names per RFC 5987", () => {
    const header = contentDispositionAttachment("Załącznik.pdf");

    expect(header.startsWith("attachment;")).toBe(true);
    expect(header).toContain('filename="Za__cznik.pdf"');
    expect(header).toContain(
      "filename*=UTF-8''Za%C5%82%C4%85cznik.pdf",
    );
  });

  it("never emits a quote that could close the header parameter", () => {
    const header = contentDispositionAttachment('a"b.pdf');

    expect(header).toContain('filename="a_b.pdf"');
  });
});
