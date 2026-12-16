import { describe, expect, test } from 'vitest';
import {
  decideActivation, decideOnControllerChange, INITIAL_OFFLINE_STATE, offlineReducer, type OfflineState,
} from '../../src/offline/update';

// TECH_SPEC §3.3: service-worker update waiting → user chooses after a backup reminder →
// activate → reload; never auto reload when dirty. Readiness (DESIGN_SPEC §6 "Bisa dipakai
// tanpa internet di perangkat ini.") only after a verified, controlling worker.

const ready: OfflineState = { readiness: 'ready', update: 'none' };
const waiting: OfflineState = { readiness: 'ready', update: 'waiting' };

describe('readiness transitions', () => {
  test('starts checking, never ready before verification', () => {
    expect(INITIAL_OFFLINE_STATE).toEqual({ readiness: 'checking', update: 'none' });
  });

  test('verified → ready', () => {
    expect(offlineReducer(INITIAL_OFFLINE_STATE, { type: 'verified' }).readiness).toBe('ready');
  });

  test('a failed install or verification → failed, not ready', () => {
    expect(offlineReducer(INITIAL_OFFLINE_STATE, { type: 'verify-failed' }).readiness).toBe('failed');
  });

  test('no service worker support → unsupported, never ready', () => {
    const state = offlineReducer(INITIAL_OFFLINE_STATE, { type: 'unsupported' });
    expect(state.readiness).toBe('unsupported');
    expect(offlineReducer(state, { type: 'verified' }).readiness).toBe('unsupported');
  });

  // Fix round 1: a hard reload bypasses the worker; the page is not controlled although a worker is active.
  test('an active worker that does not control the page → reload-needed, not stuck checking', () => {
    expect(offlineReducer(INITIAL_OFFLINE_STATE, { type: 'uncontrolled' }).readiness).toBe('reload-needed');
  });

  test('reload-needed becomes ready once a worker claims and verifies the page', () => {
    const state = offlineReducer(INITIAL_OFFLINE_STATE, { type: 'uncontrolled' });
    expect(offlineReducer(state, { type: 'verified' }).readiness).toBe('ready');
  });

  test('a failed update install keeps readiness and shows no update', () => {
    expect(offlineReducer(ready, { type: 'update-failed' })).toEqual(ready);
  });
});

describe('update transitions', () => {
  test('an installed update waits; readiness of the old shell is kept', () => {
    expect(offlineReducer(ready, { type: 'update-waiting' })).toEqual(waiting);
  });

  test('activation starts only from waiting', () => {
    expect(offlineReducer(waiting, { type: 'activation-started' }).update).toBe('activating');
    expect(offlineReducer(ready, { type: 'activation-started' }).update).toBe('none');
  });

  test('a controller change this tab did not ask for becomes "updated elsewhere"', () => {
    expect(offlineReducer(waiting, { type: 'controller-changed', requestedHere: false }).update).toBe('updated-elsewhere');
  });

  // Fix round 1: this tab chose the update but is dirty when the new worker takes over.
  test('a controller change this tab asked for (but did not reload) becomes "activated here"', () => {
    const activating: OfflineState = { readiness: 'ready', update: 'activating' };
    expect(offlineReducer(activating, { type: 'controller-changed', requestedHere: true }).update).toBe('activated-here');
  });
});

describe('activation decision (user choice, dirty guard)', () => {
  test('waiting and clean → activate', () => {
    expect(decideActivation(waiting, false)).toBe('activate');
  });

  test('waiting but dirty → blocked, the user keeps the form', () => {
    expect(decideActivation(waiting, true)).toBe('blocked-dirty');
  });

  test('nothing waiting → nothing to activate', () => {
    expect(decideActivation(ready, false)).toBe('not-waiting');
    expect(decideActivation({ readiness: 'ready', update: 'activating' }, false)).toBe('not-waiting');
  });
});

describe('controller change decision (never auto reload when dirty)', () => {
  test('requested here and clean → reload into the new shell', () => {
    expect(decideOnControllerChange({ requestedHere: true, dirty: false })).toBe('reload');
  });

  test('requested here but dirty by now → stay', () => {
    expect(decideOnControllerChange({ requestedHere: true, dirty: true })).toBe('stay');
  });

  test('activated by another tab → stay, even when clean', () => {
    expect(decideOnControllerChange({ requestedHere: false, dirty: false })).toBe('stay');
  });
});
