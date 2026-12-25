export const english = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('lang') === 'en';
export const locale = english ? 'en-US' : 'id-ID';
export function t(id: string, en: string): string { return english ? en : id; }
export function languageLink() {
  if (typeof window === 'undefined') return '?lang=en';
  const url = new URL(window.location.href);
  if (english) url.searchParams.delete('lang');
  else url.searchParams.set('lang','en');
  return url.pathname + url.search + url.hash;
}
