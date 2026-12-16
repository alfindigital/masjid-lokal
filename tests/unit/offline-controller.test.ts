import { describe, expect, test } from 'vitest';
import { SKIP_WAITING_MESSAGE } from '../../src/offline/protocol';
import {
  createOfflineController, type ContainerLike, type OfflineDeps, type RegistrationLike, type WorkerLike,
} from '../../src/offline/register';

// T08: the page-side controller over the service-worker container. Fakes stand in for the
// browser objects; the real lifecycle is exercised by tests/e2e/offline.spec.ts.

class FakeWorker extends EventTarget implements WorkerLike {
  readonly messages: unknown[] = [];
  constructor(public state: ServiceWorkerState, readonly name: string) { super(); }
  postMessage(message: unknown): void { this.messages.push(message); }
  become(state: ServiceWorkerState): void { this.state = state; this.dispatchEvent(new Event('statechange')); }
}

class FakeRegistration extends EventTarget implements RegistrationLike {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = null;
  updates = 0;
  update(): Promise<void> { this.updates += 1; return Promise.resolve(); }
  /** A new worker starts installing (browser fires updatefound). */
  found(worker: FakeWorker): void { this.installing = worker; this.dispatchEvent(new Event('updatefound')); }
}

class FakeContainer extends EventTarget implements ContainerLike {
  registered: { url: string; options: RegistrationOptions | undefined }[] = [];
  constructor(public controller: FakeWorker | null, readonly registration: FakeRegistration, readonly fail = false) { super(); }
  register(url: string, options?: RegistrationOptions): Promise<RegistrationLike> {
    this.registered.push({ url, options });
    return this.fail ? Promise.reject(new Error('SecurityError')) : Promise.resolve(this.registration);
  }
  claim(worker: FakeWorker): void { this.controller = worker; this.dispatchEvent(new Event('controllerchange')); }
}

interface Setup { container: FakeContainer; registration: FakeRegistration; reloads: number[]; verified: WorkerLike[]; deps: OfflineDeps }

function setup(options: { controller?: FakeWorker | null; verifyOk?: boolean; verifyResults?: boolean[]; fail?: boolean } = {}): Setup {
  const registration = new FakeRegistration();
  const container = new FakeContainer(options.controller ?? null, registration, options.fail ?? false);
  const reloads: number[] = [];
  const verified: WorkerLike[] = [];
  const deps: OfflineDeps = {
    container,
    reload: () => { reloads.push(1); },
    verify: (worker) => {
      verified.push(worker);
      return Promise.resolve(options.verifyResults?.[verified.length - 1] ?? options.verifyOk ?? true);
    },
  };
  return { container, registration, reloads, verified, deps };
}

const flush = () => new Promise((done) => setTimeout(done, 0));

describe('readiness: only after control AND cache verification', () => {
  test('no service worker container → unsupported', async () => {
    const controller = createOfflineController({ ...setup().deps, container: undefined });
    await controller.start();
    expect(controller.getState().readiness).toBe('unsupported');
  });

  test('registers ./sw.js for the app scope with the HTTP cache bypassed for updates', async () => {
    const s = setup();
    await createOfflineController(s.deps).start();
    expect(s.container.registered).toEqual([{ url: './sw.js', options: { scope: './', updateViaCache: 'none' } }]);
  });

  test('first install: stays checking until the worker claims the page, then verifies it', async () => {
    const s = setup();
    const controller = createOfflineController(s.deps);
    await controller.start();
    expect(controller.getState().readiness).toBe('checking');
    expect(s.verified).toEqual([]);
    const worker = new FakeWorker('activated', 'v1');
    s.container.claim(worker);
    await flush();
    expect(s.verified).toEqual([worker]);
    expect(controller.getState().readiness).toBe('ready');
  });

  test('a controlled page whose cache fails verification is not ready', async () => {
    const s = setup({ controller: new FakeWorker('activated', 'v1'), verifyOk: false });
    const controller = createOfflineController(s.deps);
    await controller.start();
    await flush();
    expect(controller.getState().readiness).toBe('failed');
  });

  test('a failed first install (worker redundant) → failed, never ready', async () => {
    const s = setup();
    const controller = createOfflineController(s.deps);
    const installing = new FakeWorker('installing', 'v1');
    s.registration.installing = installing;
    await controller.start();
    installing.become('redundant');
    await flush();
    expect(controller.getState().readiness).toBe('failed');
    expect(s.verified).toEqual([]);
  });

  // Fix round 1: hard reload (Shift+F5) leaves an active worker but no controller.
  test('a hard-reloaded page (active worker, no controller) asks for a normal reload', async () => {
    const s = setup();
    s.registration.active = new FakeWorker('activated', 'v1');
    const controller = createOfflineController(s.deps);
    await controller.start();
    expect(controller.getState().readiness).toBe('reload-needed');
    expect(s.verified).toEqual([]);
  });

  test('a hard-reloaded page that a worker later claims is verified and becomes ready', async () => {
    const s = setup();
    const active = new FakeWorker('activated', 'v1');
    s.registration.active = active;
    const controller = createOfflineController(s.deps);
    await controller.start();
    s.container.claim(active);
    await flush();
    expect(controller.getState().readiness).toBe('ready');
  });

  test('a registration error → failed', async () => {
    const controller = createOfflineController(setup({ fail: true }).deps);
    await controller.start();
    expect(controller.getState().readiness).toBe('failed');
  });
});

describe('updates: waiting until the user chooses', () => {
  async function readyWithController(): Promise<Setup & { controller: ReturnType<typeof createOfflineController> }> {
    const s = setup({ controller: new FakeWorker('activated', 'v1') });
    const controller = createOfflineController(s.deps);
    await controller.start();
    await flush();
    return { ...s, controller };
  }

  test('an installed update is reported as waiting and nothing is activated', async () => {
    const s = await readyWithController();
    const next = new FakeWorker('installing', 'v2');
    s.registration.found(next);
    s.registration.waiting = next;
    next.become('installed');
    expect(s.controller.getState()).toEqual({ readiness: 'ready', update: 'waiting' });
    expect(next.messages).toEqual([]);
  });

  test('a worker already waiting at load is reported as waiting', async () => {
    const s = setup({ controller: new FakeWorker('activated', 'v1') });
    s.registration.waiting = new FakeWorker('installed', 'v2');
    const controller = createOfflineController(s.deps);
    await controller.start();
    expect(controller.getState().update).toBe('waiting');
  });

  test('a failed update install (redundant) shows no update and keeps readiness', async () => {
    const s = await readyWithController();
    const next = new FakeWorker('installing', 'v2');
    s.registration.found(next);
    next.become('redundant');
    expect(s.controller.getState()).toEqual({ readiness: 'ready', update: 'none' });
  });

  // Fix round 1: a failed update must re-check the active cache; readiness is withdrawn if it is gone.
  test('a failed update install re-verifies and withdraws readiness when the active cache is gone', async () => {
    const s = setup({ controller: new FakeWorker('activated', 'v1'), verifyResults: [true, false] });
    const controller = createOfflineController(s.deps);
    await controller.start();
    await flush();
    expect(controller.getState().readiness).toBe('ready');
    const next = new FakeWorker('installing', 'v2');
    s.registration.found(next);
    next.become('redundant');
    await flush();
    expect(s.verified).toHaveLength(2);
    expect(controller.getState()).toEqual({ readiness: 'failed', update: 'none' });
  });

  test('dirty state blocks activation: no skip-waiting message is sent', async () => {
    const s = await readyWithController();
    const next = new FakeWorker('installed', 'v2');
    s.registration.waiting = next;
    s.registration.found(next);
    next.become('installed');
    s.controller.setDirty(true);
    expect(s.controller.requestUpdate()).toBe('blocked-dirty');
    expect(next.messages).toEqual([]);
    expect(s.controller.getState().update).toBe('waiting');
  });

  test('clean and chosen by the user: skip-waiting goes to the waiting worker, then reload on control', async () => {
    const s = await readyWithController();
    const next = new FakeWorker('installed', 'v2');
    s.registration.waiting = next;
    s.registration.found(next);
    next.become('installed');
    expect(s.controller.requestUpdate()).toBe('activate');
    expect(next.messages).toEqual([SKIP_WAITING_MESSAGE]);
    expect(s.controller.getState().update).toBe('activating');
    s.container.claim(next);
    expect(s.reloads).toEqual([1]);
  });

  test('another tab activating the update never reloads this tab', async () => {
    const s = await readyWithController();
    const next = new FakeWorker('installed', 'v2');
    s.registration.waiting = next;
    s.registration.found(next);
    next.become('installed');
    s.container.claim(next);
    await flush();
    expect(s.reloads).toEqual([]);
    expect(s.controller.getState().update).toBe('updated-elsewhere');
  });

  test('becoming dirty between the choice and the switch cancels the automatic reload', async () => {
    const s = await readyWithController();
    const next = new FakeWorker('installed', 'v2');
    s.registration.waiting = next;
    s.registration.found(next);
    next.become('installed');
    s.controller.requestUpdate();
    s.controller.setDirty(true);
    s.container.claim(next);
    expect(s.reloads).toEqual([]);
    // Fix round 1: this tab chose the update, so it must not be reported as "another tab".
    expect(s.controller.getState().update).toBe('activated-here');
  });

  // T09 (T08 leftover): requestedHere is consumed by the switch it asked for.
  test('a consumed update request never makes a later update chosen elsewhere reload this tab', async () => {
    const s = await readyWithController();
    const v2 = new FakeWorker('installed', 'v2');
    s.registration.waiting = v2;
    s.registration.found(v2);
    v2.become('installed');
    s.controller.requestUpdate();
    s.controller.setDirty(true);
    s.container.claim(v2);
    expect(s.controller.getState().update).toBe('activated-here');
    s.controller.setDirty(false);
    const v3 = new FakeWorker('installed', 'v3');
    s.registration.waiting = v3;
    s.registration.found(v3);
    v3.become('installed');
    s.container.claim(v3);
    expect(s.reloads).toEqual([]);
    expect(s.controller.getState().update).toBe('updated-elsewhere');
  });

  test('a manual reload is refused while dirty and allowed when clean', async () => {
    const s = await readyWithController();
    s.controller.setDirty(true);
    expect(s.controller.reloadNow()).toBe(false);
    s.controller.setDirty(false);
    expect(s.controller.reloadNow()).toBe(true);
    expect(s.reloads).toEqual([1]);
  });

  test('subscribers are told about every state change', async () => {
    const s = setup({ controller: new FakeWorker('activated', 'v1') });
    const controller = createOfflineController(s.deps);
    const seen: string[] = [];
    controller.subscribe(() => { seen.push(controller.getState().readiness); });
    await controller.start();
    await flush();
    expect(seen).toContain('ready');
  });
});
