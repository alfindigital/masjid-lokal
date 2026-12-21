// Runs before first paint. If this browser has a previous session, mark <html> so the
// prerendered signed-out screen stays hidden and returning users never see it.
// The key must equal LAST_MASJID_KEY in src/client/api/read-cache.ts (checked by a unit test).
try {
  if (window.localStorage.getItem('masjid-lokal:v2:last-masjid-id') !== null) {
    document.documentElement.setAttribute('data-returning', '1');
  }
} catch {
  // Storage blocked: treat as a new visitor.
}
