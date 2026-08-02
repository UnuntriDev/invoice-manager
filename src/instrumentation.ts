export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { warnAboutAttachmentStorage } = await import(
      "@/lib/storage/attachment-storage-check"
    );
    await warnAboutAttachmentStorage();

    const { startCronWorker } = await import("@/lib/cron/worker");
    startCronWorker();
  }
}
