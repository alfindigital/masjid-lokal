// Blob download (FR-06 CSV, TECH_SPEC §1.4). Starting a download does not
// prove the file was saved; callers say "unduhan dimulai", never "tersimpan".

export function startDownload(text: string, fileName: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}
