import { getAttachmentStorageStatus } from "@/lib/storage/attachment-storage";

/**
 * Zły montaż wolumenu objawia się dopiero przy pierwszym uploadzie albo po
 * redeployu, gdy załączniki znikają. Sprawdzamy to raz przy starcie, żeby ślad
 * był w logu wdrożenia, a nie w zgłoszeniu użytkownika.
 *
 * Moduł jest ładowany wyłącznie dynamicznie z gałęzi Node w `instrumentation`:
 * statyczny import wciągnąłby `fs` i `path` do bundla Edge Runtime.
 */
export async function warnAboutAttachmentStorage(): Promise<void> {
  try {
    const status = await getAttachmentStorageStatus();

    if (!status.writable) {
      console.error("[storage] Katalog uploadów nie jest zapisywalny", {
        error: status.error,
        hint: "Sprawdź montaż wolumenu i uprawnienia użytkownika procesu.",
      });
      return;
    }

    if (status.ephemeralRoot && process.env.NODE_ENV === "production") {
      console.warn("[storage] UPLOAD_DIR nieustawiony", {
        hint: "Załączniki trafiają do warstwy obrazu i zostaną skasowane przy kolejnym wdrożeniu. Zamontuj wolumen i ustaw UPLOAD_DIR.",
      });
    }
  } catch (error) {
    // Diagnostyka nie może przewrócić startu aplikacji.
    console.error("[storage] Nie udało się sprawdzić katalogu uploadów", error);
  }
}
