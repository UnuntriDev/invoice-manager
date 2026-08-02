import prisma from "@/lib/prisma";
import {
  getAttachmentStorageStatus,
  type AttachmentStorageStatus,
} from "@/lib/storage/attachment-storage";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

/**
 * Storage nie decyduje o kodzie odpowiedzi: źle zamontowany wolumen blokuje
 * tylko załączniki, a 503 wysłałoby Railway w pętlę restartów, która niczego
 * nie naprawi. Stan jest raportowany, nie eskalowany.
 */
function storageState(status: AttachmentStorageStatus) {
  if (!status.writable) return "unavailable";
  return status.ephemeralRoot ? "ephemeral" : "ok";
}

export async function GET() {
  try {
    const [, storage] = await Promise.all([
      prisma.$queryRaw`SELECT 1`,
      getAttachmentStorageStatus(),
    ]);

    return Response.json(
      {
        status: "ok",
        checks: { database: "ok", storage: storageState(storage) },
      },
      { headers: noStore },
    );
  } catch {
    return Response.json(
      { status: "unhealthy", checks: { database: "unavailable" } },
      { status: 503, headers: noStore },
    );
  }
}
