import { randomUUID } from "crypto";
import { constants as fsConstants, promises as fs, type Dirent } from "fs";
import path from "path";

/**
 * Powód wstrzymania kasowania. Reconciler ufa bazie, więc jej niepełny albo
 * pusty widok (świeży wolumen, zły DATABASE_URL, częściowo odtworzony backup)
 * zamieniłby każdy istniejący załącznik w osieroconego kandydata.
 */
export interface AttachmentSafetyStop {
  reason: "no-referenced-attachments" | "orphan-share-too-high";
  candidates: number;
  totalFiles: number;
}

export interface AttachmentReconciliationReport {
  deletedOrphans: string[];
  errors: Array<{ fileKey: string; error: unknown }>;
  skippedOrphans: string[];
  safetyStop: AttachmentSafetyStop | null;
}

/** Poniżej tego progu kasowanie jest zbyt małe, by mogło być awarią bazy. */
export const ORPHAN_SAFETY_FLOOR = 20;
/** Udział osieroconych plików, powyżej którego kasowanie wygląda na awarię. */
export const MAX_ORPHAN_SHARE = 0.5;

function getUploadRoot(): string {
  return path.resolve(
    /*turbopackIgnore: true*/ process.env.UPLOAD_DIR || "./uploads",
  );
}

function isMissingFileError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}

export function normalizeAttachmentKey(fileKey: string): string {
  const normalized = fileKey.trim();
  if (
    normalized.length === 0 ||
    normalized === "." ||
    normalized === ".." ||
    path.isAbsolute(normalized) ||
    normalized !== path.basename(normalized) ||
    normalized.includes("/") ||
    normalized.includes("\\")
  ) {
    throw new Error("Nieprawidłowy klucz załącznika");
  }

  return normalized;
}

export function resolveAttachmentPath(fileKey: string): string {
  const key = normalizeAttachmentKey(fileKey);
  const uploadRoot = getUploadRoot();
  const resolved = path.resolve(/*turbopackIgnore: true*/ uploadRoot, key);
  const relative = path.relative(uploadRoot, resolved);

  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Ścieżka załącznika znajduje się poza katalogiem uploadów");
  }

  return resolved;
}

export interface AttachmentStorageStatus {
  writable: boolean;
  /**
   * UPLOAD_DIR nieustawiony. Katalog leży wtedy w warstwie obrazu, więc każdy
   * redeploy kasuje wszystkie załączniki. Aplikacja nie odróżni tego od
   * poprawnie zamontowanego wolumenu inaczej niż po jawnej konfiguracji.
   */
  ephemeralRoot: boolean;
  error?: string;
}

/**
 * Sprawdza katalog uploadów bez tworzenia plików: probe zostawiony w katalogu
 * wyglądałby dla reconcilera jak osierocony załącznik.
 */
export async function getAttachmentStorageStatus(): Promise<AttachmentStorageStatus> {
  const ephemeralRoot = !process.env.UPLOAD_DIR;
  try {
    const uploadRoot = getUploadRoot();
    await fs.mkdir(/* turbopackIgnore: true */ uploadRoot, { recursive: true });
    await fs.access(/* turbopackIgnore: true */ uploadRoot, fsConstants.W_OK);
    return { writable: true, ephemeralRoot };
  } catch (error) {
    return {
      writable: false,
      ephemeralRoot,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function createAttachmentLocation(extension: ".pdf" | ".xml") {
  const fileName = `${randomUUID()}${extension}`;
  return { fileName, fileKey: fileName };
}

export async function writeAttachment(
  fileKey: string,
  contents: Buffer,
): Promise<void> {
  const resolved = resolveAttachmentPath(fileKey);
  await fs.mkdir(/* turbopackIgnore: true */ path.dirname(resolved), {
    recursive: true,
  });
  await fs.writeFile(/* turbopackIgnore: true */ resolved, contents, {
    flag: "wx",
  });
}

export async function readAttachment(fileKey: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(
      /* turbopackIgnore: true */ resolveAttachmentPath(fileKey),
    );
  } catch (error) {
    if (isMissingFileError(error)) return null;
    throw error;
  }
}

export async function removeAttachmentIfExists(
  fileKey: string,
): Promise<boolean> {
  try {
    await fs.unlink(
      /* turbopackIgnore: true */ resolveAttachmentPath(fileKey),
    );
    return true;
  } catch (error) {
    if (isMissingFileError(error)) return false;
    throw error;
  }
}

async function isOlderThan(fileKey: string, cutoff: number): Promise<boolean> {
  const stats = await fs.stat(
    /* turbopackIgnore: true */ resolveAttachmentPath(fileKey),
  );
  return stats.mtimeMs <= cutoff;
}

export async function reconcileAttachmentStorage(
  referencedFileKeys: string[],
  gracePeriodMs = 60 * 60 * 1000,
): Promise<AttachmentReconciliationReport> {
  const report: AttachmentReconciliationReport = {
    deletedOrphans: [],
    errors: [],
    skippedOrphans: [],
    safetyStop: null,
  };
  const referenced = new Set<string>();
  for (const fileKey of referencedFileKeys) {
    try {
      referenced.add(normalizeAttachmentKey(fileKey));
    } catch (error) {
      report.errors.push({ fileKey, error });
    }
  }

  const uploadRoot = getUploadRoot();
  const cutoff = Date.now() - gracePeriodMs;
  let entries: Dirent[];
  try {
    entries = await fs.readdir(/* turbopackIgnore: true */ uploadRoot, {
      withFileTypes: true,
    });
  } catch (error) {
    if (isMissingFileError(error)) return report;
    throw error;
  }

  // Najpierw pełna lista kandydatów, dopiero potem decyzja. Kasowanie w locie
  // uniemożliwiłoby ocenę skali operacji, zanim pierwsze pliki znikną.
  const files = entries.filter((entry) => entry.isFile());
  const candidates: string[] = [];
  for (const entry of files) {
    const fileKey = entry.name;
    if (referenced.has(fileKey)) continue;
    try {
      if (await isOlderThan(fileKey, cutoff)) candidates.push(fileKey);
    } catch (error) {
      report.errors.push({ fileKey, error });
    }
  }

  const safetyStop = detectSafetyStop(
    candidates.length,
    files.length,
    referenced.size,
  );
  if (safetyStop) {
    report.safetyStop = safetyStop;
    report.skippedOrphans = candidates;
    return report;
  }

  for (const fileKey of candidates) {
    try {
      if (await removeAttachmentIfExists(fileKey)) {
        report.deletedOrphans.push(fileKey);
      }
    } catch (error) {
      report.errors.push({ fileKey, error });
    }
  }

  return report;
}

function detectSafetyStop(
  candidates: number,
  totalFiles: number,
  referencedCount: number,
): AttachmentSafetyStop | null {
  if (candidates === 0) return null;

  // Baza nie zna ani jednego załącznika, a na dysku leżą pliki.
  if (referencedCount === 0) {
    return { reason: "no-referenced-attachments", candidates, totalFiles };
  }

  if (
    candidates >= ORPHAN_SAFETY_FLOOR &&
    candidates > totalFiles * MAX_ORPHAN_SHARE
  ) {
    return { reason: "orphan-share-too-high", candidates, totalFiles };
  }

  return null;
}
