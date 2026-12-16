// Clipboard write with an explicit outcome (FR-06 "salin teks dengan fallback
// pilih teks"). The API is missing outside secure contexts and may be denied;
// false means the caller must offer the selectable-text fallback.

export async function writeClipboard(text: string): Promise<boolean> {
  const clipboard = (navigator as Partial<Navigator>).clipboard;
  if (clipboard === undefined) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
