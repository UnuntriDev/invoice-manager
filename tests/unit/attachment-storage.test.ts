import { promises as fs } from "fs";
import os from "os";
import path from "path";

describe("attachment filesystem storage", () => {
  let temporaryDirectory: string;
  let previousUploadDirectory: string | undefined;

  beforeEach(async () => {
    previousUploadDirectory = process.env.UPLOAD_DIR;
    temporaryDirectory = await fs.mkdtemp(
      path.join(os.tmpdir(), "invoice-attachments-"),
    );
    process.env.UPLOAD_DIR = temporaryDirectory;
    jest.resetModules();
  });

  afterEach(async () => {
    if (previousUploadDirectory === undefined) {
      delete process.env.UPLOAD_DIR;
    } else {
      process.env.UPLOAD_DIR = previousUploadDirectory;
    }
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  });

  it("writes, reads and removes an attachment by a relative key", async () => {
    const storage = await import("@/lib/storage/attachment-storage");
    const location = storage.createAttachmentLocation(".pdf");

    expect(path.isAbsolute(location.fileKey)).toBe(false);
    await storage.writeAttachment(location.fileKey, Buffer.from("pdf"));
    await expect(storage.readAttachment(location.fileKey)).resolves.toEqual(
      Buffer.from("pdf"),
    );
    await expect(
      storage.removeAttachmentIfExists(location.fileKey),
    ).resolves.toBe(true);
    await expect(storage.readAttachment(location.fileKey)).resolves.toBeNull();
  });

  it.each(["../outside.pdf", "folder/file.pdf", "C:\\outside.pdf", "/tmp/out.pdf"])(
    "rejects an unsafe attachment key: %s",
    async (fileKey) => {
      const storage = await import("@/lib/storage/attachment-storage");
      await expect(
        storage.writeAttachment(fileKey, Buffer.from("unsafe")),
      ).rejects.toThrow("Nieprawidłowy klucz");
    },
  );

  it("removes only old unreferenced files", async () => {
    const storage = await import("@/lib/storage/attachment-storage");
    const referenced = storage.createAttachmentLocation(".pdf");
    const orphan = storage.createAttachmentLocation(".pdf");
    await storage.writeAttachment(referenced.fileKey, Buffer.from("kept"));
    await storage.writeAttachment(orphan.fileKey, Buffer.from("orphan"));
    const oldTimestamp = new Date(Date.now() - 2_000);
    await fs.utimes(
      storage.resolveAttachmentPath(referenced.fileKey),
      oldTimestamp,
      oldTimestamp,
    );
    await fs.utimes(
      storage.resolveAttachmentPath(orphan.fileKey),
      oldTimestamp,
      oldTimestamp,
    );

    const report = await storage.reconcileAttachmentStorage(
      [referenced.fileKey],
      0,
    );

    expect(report.deletedOrphans).toContain(orphan.fileKey);
    expect(report.safetyStop).toBeNull();
    await expect(storage.readAttachment(referenced.fileKey)).resolves.toEqual(
      Buffer.from("kept"),
    );
  });

  it("deletes nothing when the database reports no referenced attachments", async () => {
    const storage = await import("@/lib/storage/attachment-storage");
    const keys = await writeAgedAttachments(storage, 2);

    const report = await storage.reconcileAttachmentStorage([], 0);

    expect(report.safetyStop).toEqual({
      reason: "no-referenced-attachments",
      candidates: 2,
      totalFiles: 2,
    });
    expect(report.deletedOrphans).toEqual([]);
    expect(report.skippedOrphans).toHaveLength(2);
    for (const fileKey of keys) {
      await expect(storage.readAttachment(fileKey)).resolves.not.toBeNull();
    }
  });

  it("deletes nothing when orphans dominate the upload directory", async () => {
    const storage = await import("@/lib/storage/attachment-storage");
    const [referencedKey, ...orphanKeys] = await writeAgedAttachments(
      storage,
      storage.ORPHAN_SAFETY_FLOOR + 1,
    );

    const report = await storage.reconcileAttachmentStorage(
      [referencedKey],
      0,
    );

    expect(report.safetyStop).toMatchObject({
      reason: "orphan-share-too-high",
      candidates: storage.ORPHAN_SAFETY_FLOOR,
    });
    expect(report.deletedOrphans).toEqual([]);
    for (const fileKey of orphanKeys) {
      await expect(storage.readAttachment(fileKey)).resolves.not.toBeNull();
    }
  });
});

describe("attachment storage status", () => {
  let temporaryDirectory: string;
  let previousUploadDirectory: string | undefined;

  beforeEach(async () => {
    previousUploadDirectory = process.env.UPLOAD_DIR;
    temporaryDirectory = await fs.mkdtemp(
      path.join(os.tmpdir(), "invoice-storage-status-"),
    );
    jest.resetModules();
  });

  afterEach(async () => {
    if (previousUploadDirectory === undefined) {
      delete process.env.UPLOAD_DIR;
    } else {
      process.env.UPLOAD_DIR = previousUploadDirectory;
    }
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  });

  it("reports a configured writable directory as durable", async () => {
    process.env.UPLOAD_DIR = temporaryDirectory;
    const storage = await import("@/lib/storage/attachment-storage");

    await expect(storage.getAttachmentStorageStatus()).resolves.toEqual({
      writable: true,
      ephemeralRoot: false,
    });
  });

  it("flags a missing UPLOAD_DIR as an ephemeral location", async () => {
    delete process.env.UPLOAD_DIR;
    const storage = await import("@/lib/storage/attachment-storage");

    const status = await storage.getAttachmentStorageStatus();

    expect(status.ephemeralRoot).toBe(true);
  });

  it("reports an unusable directory instead of throwing", async () => {
    const blockingFile = path.join(temporaryDirectory, "not-a-directory");
    await fs.writeFile(blockingFile, "x");
    process.env.UPLOAD_DIR = path.join(blockingFile, "uploads");
    const storage = await import("@/lib/storage/attachment-storage");

    const status = await storage.getAttachmentStorageStatus();

    expect(status.writable).toBe(false);
    expect(status.error).toBeTruthy();
  });
});

async function writeAgedAttachments(
  storage: typeof import("@/lib/storage/attachment-storage"),
  count: number,
): Promise<string[]> {
  const aged = new Date(Date.now() - 2_000);
  const keys: string[] = [];
  for (let index = 0; index < count; index++) {
    const { fileKey } = storage.createAttachmentLocation(".pdf");
    await storage.writeAttachment(fileKey, Buffer.from(`file-${index}`));
    await fs.utimes(storage.resolveAttachmentPath(fileKey), aged, aged);
    keys.push(fileKey);
  }
  return keys;
}
