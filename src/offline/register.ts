// Page-side service-worker controller (T08). Imported only from the
// `__DISTRIBUTION__ === 'pwa'` branch of src/app/bootstrap.ts, so the portable bundle
// drops it entirely (DL-003; verify:artifacts rejects service-worker APIs there).
//
// Readiness = the page is controlled AND the controlling worker re-verified its cache.
// Updates wait for the user's choice; the tab that chose reloads once the new worker
// controls it, but only while clean. Other tabs never reload by themselves.
import { isVerifyReply, SKIP_WAITING_MESSAGE, VERIFY_MESSAGE } from './protocol';
import {
  decideActivation, decideOnControllerChange, INITIAL_OFFLINE_STATE, offlineReducer,
  type ActivationDecision, type OfflineEvent, type OfflineState,
} from './update';

export interface WorkerLike extends EventTarget {
  readonly state: ServiceWorkerState;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

export interface RegistrationLike extends EventTarget {
  readonly installing: WorkerLike | null;
  readonly waiting: WorkerLike | null;
  readonly active: WorkerLike | null;
}

export interface ContainerLike extends EventTarget {
  readonly controller: WorkerLike | null;
  register(url: string, options?: RegistrationOptions): Promise<RegistrationLike>;
}

export interface OfflineDeps {
  /** undefined when the browser has no service-worker support (or not a secure context). */
  container: ContainerLike | undefined;
  reload: () => void;
  /** Asks the controlling worker to re-check every cached byte. */
  verify: (worker: WorkerLike) => Promise<boolean>;
}

export interface OfflineController {
  start: () => Promise<void>;
  getState: () => OfflineState;
  subscribe: (listener: () => void) => () => void;
  /** editorDirty OR needsFileSave as seen by the UI (TECH_SPEC §5). */
  setDirty: (dirty: boolean) => void;
  /** The user chose "Perbarui aplikasi". */
  requestUpdate: () => ActivationDecision;
  /** The user chose to reload after another tab updated; refused while dirty. */
  reloadNow: () => boolean;
}

export const WORKER_URL = './sw.js';
const VERIFY_TIMEOUT_MS = 15_000;

export function createOfflineController(deps: OfflineDeps): OfflineController {
  let state = INITIAL_OFFLINE_STATE;
  let dirty = false;
  let controlled = false;
  let requestedHere = false;
  let registration: RegistrationLike | null = null;
  const listeners = new Set<() => void>();

  const dispatch = (event: OfflineEvent) => {
    const next = offlineReducer(state, event);
    if (next === state) return;
    state = next;
    for (const listener of listeners) listener();
  };

  const verifyController = async () => {
    const worker = deps.container?.controller ?? null;
    if (worker === null) return;
    dispatch((await deps.verify(worker).catch(() => false)) ? { type: 'verified' } : { type: 'verify-failed' });
  };

  const watchInstalling = (worker: WorkerLike | null) => {
    if (worker === null) return;
    const onState = () => {
      if (worker.state === 'installed' && controlled) dispatch({ type: 'update-waiting' });
      if (worker.state === 'redundant') {
        if (!controlled) dispatch({ type: 'verify-failed' });
        else {
          // Fix round 1: re-check the active cache, so readiness is withdrawn if it is gone.
          dispatch({ type: 'update-failed' });
          void verifyController();
        }
      }
      if (worker.state === 'installed' || worker.state === 'redundant') worker.removeEventListener('statechange', onState);
    };
    worker.addEventListener('statechange', onState);
  };

  const onControllerChange = () => {
    if (!controlled) {
      controlled = true; // first install: the worker claimed this page
      void verifyController();
      return;
    }
    // T09: the request is consumed by this switch; a later update chosen elsewhere must not reload us.
    const chosenHere = requestedHere;
    requestedHere = false;
    if (decideOnControllerChange({ requestedHere: chosenHere, dirty }) === 'reload') {
      deps.reload();
      return;
    }
    dispatch({ type: 'controller-changed', requestedHere: chosenHere });
    void verifyController();
  };

  return {
    async start() {
      const container = deps.container;
      if (container === undefined) {
        dispatch({ type: 'unsupported' });
        return;
      }
      controlled = container.controller !== null;
      container.addEventListener('controllerchange', onControllerChange);
      try {
        registration = await container.register(WORKER_URL, { scope: './', updateViaCache: 'none' });
      } catch {
        dispatch({ type: 'verify-failed' });
        return;
      }
      registration.addEventListener('updatefound', () => { watchInstalling(registration?.installing ?? null); });
      watchInstalling(registration.installing);
      if (registration.waiting !== null && controlled) dispatch({ type: 'update-waiting' });
      // Fix round 1: after a hard reload a worker is active but this page is not controlled.
      if (!controlled && registration.active !== null) dispatch({ type: 'uncontrolled' });
      if (controlled) await verifyController();
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setDirty(next) { dirty = next; },
    requestUpdate() {
      const decision = decideActivation(state, dirty);
      const waiting = registration?.waiting ?? null;
      if (decision !== 'activate' || waiting === null) return decision === 'activate' ? 'not-waiting' : decision;
      requestedHere = true;
      dispatch({ type: 'activation-started' });
      waiting.postMessage(SKIP_WAITING_MESSAGE);
      return decision;
    },
    reloadNow() {
      if (dirty) return false;
      deps.reload();
      return true;
    },
  };
}

/** Sends VERIFY over a MessageChannel and waits for the worker's verdict. */
export function verifyByMessage(worker: WorkerLike, timeoutMs = VERIFY_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => { resolve(false); channel.port1.close(); }, timeoutMs);
    channel.port1.onmessage = (event: MessageEvent<unknown>) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(isVerifyReply(event.data) && event.data.ok);
    };
    worker.postMessage(VERIFY_MESSAGE, [channel.port2]);
  });
}

/** Browser wiring; only called in the PWA build. */
export function startOffline(): OfflineController {
  const container = 'serviceWorker' in navigator ? navigator.serviceWorker : undefined;
  const controller = createOfflineController({
    container,
    reload: () => { window.location.reload(); },
    verify: (worker) => verifyByMessage(worker),
  });
  void controller.start();
  return controller;
}
