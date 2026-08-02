const MAX_FILE_NAME_LENGTH = 120;
// Znaki sterujące oraz separatory ścieżek nie mogą trafić do nazwy zapisanej
// w bazie ani do nagłówka odpowiedzi.
const UNSAFE_CHARACTERS = /[\p{Cc}\p{Cf}/\\:*?"<>|]/gu;

/**
 * Sprowadza nazwę pliku podaną przez użytkownika do bezpiecznej postaci.
 * Zwraca `null`, gdy po oczyszczeniu nic sensownego nie zostaje: wywołujący
 * używa wtedy nazwy wygenerowanej.
 */
export function sanitizeUploadFileName(
  rawName: string | undefined | null,
  extension: ".pdf" | ".xml",
): string | null {
  if (!rawName) return null;

  const base = rawName.split(/[/\\]/).pop() ?? "";
  const cleaned = base
    .replace(UNSAFE_CHARACTERS, "")
    .replace(/\s+/g, " ")
    .trim()
    // Wiodące kropki dają nazwy ukryte i pułapki w rodzaju "..".
    .replace(/^\.+/, "")
    .trim();

  if (cleaned.length === 0) return null;

  const withoutExtension = cleaned.toLowerCase().endsWith(extension)
    ? cleaned.slice(0, -extension.length)
    : cleaned;
  const trimmed = withoutExtension
    .slice(0, MAX_FILE_NAME_LENGTH - extension.length)
    .trim();

  return trimmed.length === 0 ? null : `${trimmed}${extension}`;
}

/**
 * Buduje `Content-Disposition` zgodnie z RFC 6266: parametr ASCII dla starych
 * klientów i `filename*` w RFC 5987, bez którego polskie znaki w nazwie
 * zamieniają się w krzaki.
 */
export function contentDispositionAttachment(fileName: string): string {
  const asciiFallback =
    fileName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_") || "zalacznik";

  return [
    "attachment",
    `filename="${asciiFallback}"`,
    `filename*=UTF-8''${encodeRFC5987(fileName)}`,
  ].join("; ");
}

function encodeRFC5987(value: string): string {
  return encodeURIComponent(value)
    .replace(/['()*]/g, (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
    )
    .replace(/%(7C|60|5E)/g, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
}
