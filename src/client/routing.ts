export type AppLocation =
  | { kind: 'app' }
  | { kind: 'public'; slug: string }
  | { kind: 'tv'; slug: string }
  | { kind: 'invite'; token: string };

export type AppTab = 'ringkasan' | 'catat' | 'laporan' | 'masjid';

export function parseAppLocation(pathname: string): AppLocation {
  const trimmed = pathname.replace(/\/+$/, '') || '/';
  if (trimmed.startsWith('/m/')) {
    const slugRaw = trimmed.slice(3);
    if (slugRaw.length > 0 && !slugRaw.includes('/')) {
      try {
        return { kind: 'public', slug: decodeURIComponent(slugRaw) };
      } catch {
        return { kind: 'public', slug: slugRaw };
      }
    }
  }
  if (trimmed.startsWith('/tv/')) {
    const slugRaw = trimmed.slice(4);
    if (slugRaw.length > 0 && !slugRaw.includes('/')) {
      try {
        return { kind: 'tv', slug: decodeURIComponent(slugRaw) };
      } catch {
        return { kind: 'tv', slug: slugRaw };
      }
    }
  }
  if (trimmed.startsWith('/gabung/')) {
    const tokenRaw = trimmed.slice(8);
    if (tokenRaw.length > 0 && !tokenRaw.includes('/')) {
      try {
        return { kind: 'invite', token: decodeURIComponent(tokenRaw) };
      } catch {
        return { kind: 'invite', token: tokenRaw };
      }
    }
  }
  return { kind: 'app' };
}
