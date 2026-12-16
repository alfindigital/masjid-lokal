import { createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../ui/tokens.css';
import '../ui/global.css';
import '../ui/print.css';
import { App } from './App';
import { resolveMode } from './mode';
import { startOffline } from '../offline/register';
import { openRepository } from '../storage/select';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('BOOT_ROOT_MISSING: element #root not found');
}

// TECH_SPEC §1.2 v0.3: the build constant decides the mode; the protocol only warns.
const { mode, mismatch } = resolveMode(__DISTRIBUTION__, window.location.protocol);
// Storage follows the same constant (IndexedDB for pwa, memory for portable). Only the
// application facade (src/app/application.ts) uses it; opening never throws, failures surface per call.
const repository = openRepository();
// DL-003: the worker is registered only in the PWA build, so this branch and
// src/offline/register.ts are removed from the portable bundle. The dev server has no sw.js.
const offline = __DISTRIBUTION__ === 'pwa' && import.meta.env.PROD ? startOffline() : null;

createRoot(container).render(createElement(StrictMode, null, createElement(App, { mode, mismatch, repository, offline })));
