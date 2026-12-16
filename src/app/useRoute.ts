import { useEffect, useState } from 'react';

// Hash routing (TECH_SPEC §1.2): no deep link needs a server rewrite, and it
// works the same on a file URL. Unknown hashes fall back to the summary.

export type Route = 'ringkasan' | 'catat' | 'laporan' | 'data';

export const ROUTES: readonly { route: Route; label: string }[] = [
  { route: 'ringkasan', label: 'Ringkasan' },
  { route: 'catat', label: 'Catat' },
  { route: 'laporan', label: 'Laporan' },
  { route: 'data', label: 'Data' },
];

export function routeHref(route: Route): string {
  return `#/${route}`;
}

function parse(hash: string): Route {
  const name = hash.replace(/^#\/?/, '');
  return ROUTES.find((item) => item.route === name)?.route ?? 'ringkasan';
}

export function useRoute(): [Route, (route: Route) => void] {
  const [route, setRoute] = useState<Route>(() => parse(window.location.hash));
  useEffect(() => {
    const update = () => { setRoute(parse(window.location.hash)); };
    window.addEventListener('hashchange', update);
    return () => { window.removeEventListener('hashchange', update); };
  }, []);
  const navigate = (next: Route) => {
    window.location.hash = routeHref(next);
    setRoute(next);
  };
  return [route, navigate];
}
