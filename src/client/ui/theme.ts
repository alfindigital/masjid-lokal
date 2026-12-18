import type { ThemePreference } from '../api/read-cache';

export type ResolvedTheme = 'light' | 'dark';

const LIGHT_THEME_COLOR = '#F6F5F3';
const DARK_THEME_COLOR = '#101412';

export function resolveThemePreference(
  preference: ThemePreference,
  prefersDark: boolean,
): ResolvedTheme {
  if (preference === 'dark') return 'dark';
  if (preference === 'light') return 'light';
  return prefersDark ? 'dark' : 'light';
}

export function readSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function syncDocumentTheme(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset['theme'] = resolved;
  const metaThemeColor = document.querySelector('meta[name="theme-color"]');
  if (metaThemeColor !== null) {
    metaThemeColor.setAttribute(
      'content',
      resolved === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR,
    );
  }
}

export function applyThemePreference(
  preference: ThemePreference,
  onResolvedChange?: (resolved: ResolvedTheme) => void,
): () => void {
  const mql =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;

  const update = (notify: boolean) => {
    const resolved = resolveThemePreference(preference, mql?.matches ?? false);
    syncDocumentTheme(resolved);
    if (notify) {
      onResolvedChange?.(resolved);
    }
  };

  update(false);

  if (preference !== 'system' || mql === null || typeof mql.addEventListener !== 'function') {
    return () => undefined;
  }

  const listener = () => {
    update(true);
  };
  mql.addEventListener('change', listener);
  return () => {
    mql.removeEventListener('change', listener);
  };
}
