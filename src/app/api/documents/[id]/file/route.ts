import { NextRequest, NextResponse } from "next/server";
import * as documentService from "@/lib/services/document.service";
import { readAttachment } from "@/lib/storage/attachment-storage";
import { contentDispositionAttachment } from "@/lib/storage/attachment-filename";
import { logMissingAttachment } from "@/lib/storage/attachment-logger";
import { validateCuid } from "@/lib/api-utils";

// Typ deklarowany w bazie nie decyduje o nagłówku: wszystko spoza listy
// serwujemy jako strumień bajtów.
const SERVED_CONTENT_TYPES = new Set(["application/pdf", "application/xml"]);

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const invalid = validateCuid(id);
    if (invalid) return invalid;
    const document = await documentService.getDocumentAttachment(id);

    if (!document) {
      return NextResponse.json({ error: "Nie znaleziono dokumentu" }, { status: 404 });
    }

    if (!document.fileKey) {
      return NextResponse.json({ error: "Dokument nie ma załączonego pliku" }, { status: 404 });
    }

    const fileBuffer = await readAttachment(document.fileKey);
    if (!fileBuffer) {
      logMissingAttachment(id, document.fileKey);
      return NextResponse.json(
        { error: "Plik załącznika nie istnieje" },
        { status: 404 }
      );
    }

    const contentType = SERVED_CONTENT_TYPES.has(document.fileType ?? "")
      ? document.fileType!
      : "application/octet-stream";

    return new NextResponse(new Uint8Array(fileBuffer), {
      headers: {
        "Content-Type": contentType,
        // Podgląd PDF renderuje pdf.js z pobranych bajtów, więc nic nie wymaga
        // wyświetlania inline. Wymuszony download odbiera XML-owi możliwość
        // wykonania skryptu przez arkusz XSLT w kontekście naszej domeny.
        "Content-Disposition": contentDispositionAttachment(
          document.fileName || "zalacznik",
        ),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("[attachment-read-failed]", error);
    return NextResponse.json({ error: "Wystąpił błąd serwera" }, { status: 500 });
  }
}
