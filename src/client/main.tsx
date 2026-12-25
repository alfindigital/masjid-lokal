import { english } from './ui/i18n';
import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { App } from './App';
import { getLastMasjidId } from './api/read-cache';
import { parseAppLocation } from './routing';

const rootEl = document.getElementById('root');
if (rootEl !== null) {
  document.documentElement.lang = english ? 'en' : 'id';
  const app = (
    <StrictMode>
      <App />
    </StrictMode>
  );
  // The prerendered signed-out screen is only adopted when the first client render will match it:
  // path "/" and no previous session in this browser. Otherwise the app replaces it.
  const canHydrate =
    window.location.search === '' && window.location.hash === '' && rootEl.hasAttribute('data-prerendered') &&
    parseAppLocation(window.location.pathname).kind === 'app' &&
    getLastMasjidId() === null;
  if (canHydrate) {
    hydrateRoot(rootEl, app);
  } else {
    rootEl.replaceChildren();
    rootEl.removeAttribute('data-prerendered');
    createRoot(rootEl).render(app);
  }
}
