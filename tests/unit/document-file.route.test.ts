const mockGetDocument = jest.fn();
const mockReadAttachment = jest.fn();
const mockLogMissingAttachment = jest.fn();

jest.mock("@/lib/services/document.service", () => ({
  getDocumentAttachment: mockGetDocument,
}));

jest.mock("@/lib/storage/attachment-storage", () => ({
  readAttachment: mockReadAttachment,
}));

jest.mock("@/lib/storage/attachment-logger", () => ({
  logMissingAttachment: mockLogMissingAttachment,
}));

import { GET } from "@/app/api/documents/[id]/file/route";

beforeEach(() => {
  jest.clearAllMocks();
});

describe("GET /api/documents/[id]/file", () => {
  it("returns 404 and logs a stale file reference when the record exists but the file does not", async () => {
    const documentId = "cm12345678901234567890123";
    mockGetDocument.mockResolvedValue({
      id: documentId,
      fileKey: "missing.pdf",
      fileName: "missing.pdf",
      fileType: "application/pdf",
    });
    mockReadAttachment.mockResolvedValue(null);

    const response = await GET({} as never, {
      params: Promise.resolve({ id: documentId }),
    });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: "Plik załącznika nie istnieje",
    });
    expect(mockLogMissingAttachment).toHaveBeenCalledWith(
      documentId,
      "missing.pdf",
    );
  });

  it("serves an XML attachment as a download that the browser must not render", async () => {
    const documentId = "cm12345678901234567890123";
    mockGetDocument.mockResolvedValue({
      fileKey: "stored-key.xml",
      fileName: "Faktura źródłowa.xml",
      fileType: "application/xml",
    });
    mockReadAttachment.mockResolvedValue(Buffer.from("<Faktura />"));

    const response = await GET({} as never, {
      params: Promise.resolve({ id: documentId }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toContain("attachment");
    expect(response.headers.get("Content-Disposition")).toContain(
      "filename*=UTF-8''Faktura%20%C5%BAr%C3%B3d%C5%82owa.xml",
    );
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; sandbox",
    );
  });

  it("falls back to an opaque content type for an unexpected declared type", async () => {
    mockGetDocument.mockResolvedValue({
      fileKey: "stored-key.bin",
      fileName: "payload.svg",
      fileType: "image/svg+xml",
    });
    mockReadAttachment.mockResolvedValue(Buffer.from("<svg />"));

    const response = await GET({} as never, {
      params: Promise.resolve({ id: "cm12345678901234567890123" }),
    });

    expect(response.headers.get("Content-Type")).toBe("application/octet-stream");
  });

  it("returns 400 for an invalid identifier without reading storage", async () => {
    const response = await GET({} as never, {
      params: Promise.resolve({ id: "doc-1" }),
    });

    expect(response.status).toBe(400);
    expect(mockGetDocument).not.toHaveBeenCalled();
    expect(mockReadAttachment).not.toHaveBeenCalled();
  });
});
