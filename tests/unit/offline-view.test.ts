import { describe, expect, test } from 'vitest';
import { OFFLINE_COPY, currentOutcome, offlineView } from '../../src/features/status/offline-view';
import type { OfflineState } from '../../src/offline/update';

// T08 fix round 1: every readiness/update state gets copy that says what really
// happened (DESIGN_SPEC §6 for "ready"; TECH_SPEC §3.3 for the update prompt).

const state = (readiness: OfflineState['readiness'], update: OfflineState['update'] = 'none'): OfflineState => ({ readiness, update });

describe('readiness copy', () => {
  test('ready uses the DESIGN_SPEC §6 sentence exactly', () => {
    expect(offlineView(state('ready'), { dirty: false, outcome: 'none' }).readiness.text).toBe('Bisa dipakai tanpa internet di perangkat ini.');
  });

  test('a hard-reloaded page tells the user to reload normally instead of "Menyiapkan…"', () => {
    const view = offlineView(state('reload-needed'), { dirty: false, outcome: 'none' });
    expect(view.readiness.text).toBe(OFFLINE_COPY.reloadNeeded);
    expect(view.readiness.text).toMatch(/Muat ulang halaman seperti biasa/);
    expect(view.readiness.text).not.toBe(OFFLINE_COPY.checking);
  });
});

describe('update prompt copy', () => {
  test('no update → no prompt', () => {
    expect(offlineView(state('ready'), { dirty: false, outcome: 'none' }).prompt).toBeNull();
  });

  test('waiting shows the backup reminder and an enabled update button when clean', () => {
    const prompt = offlineView(state('ready', 'waiting'), { dirty: false, outcome: 'none' }).prompt;
    expect(prompt).toEqual({ lines: [OFFLINE_COPY.updateReady, OFFLINE_COPY.updateReminder], action: 'update', disabled: false });
  });

  test('waiting while dirty disables the button and says why', () => {
    const prompt = offlineView(state('ready', 'waiting'), { dirty: true, outcome: 'none' }).prompt;
    expect(prompt?.disabled).toBe(true);
    expect(prompt?.lines).toContain(OFFLINE_COPY.dirtyUpdate);
  });

  test('a refused activation because nothing is waiting any more says so, not "dirty form"', () => {
    const prompt = offlineView(state('ready', 'waiting'), { dirty: false, outcome: 'not-waiting' }).prompt;
    expect(prompt?.lines).toContain(OFFLINE_COPY.notWaiting);
    expect(prompt?.lines).not.toContain(OFFLINE_COPY.dirtyUpdate);
  });

  test('updated by another tab offers a reload, disabled while dirty', () => {
    const prompt = offlineView(state('ready', 'updated-elsewhere'), { dirty: true, outcome: 'none' }).prompt;
    expect(prompt).toEqual({ lines: [OFFLINE_COPY.updatedElsewhere, OFFLINE_COPY.dirtyReload], action: 'reload', disabled: true });
  });

  test('activated from this tab but kept for an unsaved form never mentions another tab', () => {
    const prompt = offlineView(state('ready', 'activated-here'), { dirty: true, outcome: 'none' }).prompt;
    expect(prompt?.lines[0]).toBe(OFFLINE_COPY.activatedHere);
    expect(prompt?.lines.join(' ')).not.toMatch(/tab lain/);
    expect(prompt?.action).toBe('reload');
    expect(prompt?.disabled).toBe(true);
  });

  test('activating shows progress without a button', () => {
    expect(offlineView(state('ready', 'activating'), { dirty: false, outcome: 'none' }).prompt).toEqual({ lines: [OFFLINE_COPY.activating], action: null, disabled: true });
  });
});

// T09 (T08 leftover): a recorded click outcome is shown only while it still describes the state.
describe('currentOutcome: no stale prompt messages', () => {
  test('a dirty refusal disappears once the page is clean again', () => {
    expect(currentOutcome({ outcome: 'blocked-dirty', stage: 'waiting' }, state('ready', 'waiting'), false)).toBe('none');
    expect(currentOutcome({ outcome: 'reload-refused', stage: 'updated-elsewhere' }, state('ready', 'updated-elsewhere'), false)).toBe('none');
  });

  test('a dirty refusal stays while the page is still dirty', () => {
    expect(currentOutcome({ outcome: 'blocked-dirty', stage: 'waiting' }, state('ready', 'waiting'), true)).toBe('blocked-dirty');
  });

  test('"not waiting" disappears when the update stage changes', () => {
    expect(currentOutcome({ outcome: 'not-waiting', stage: 'waiting' }, state('ready', 'updated-elsewhere'), false)).toBe('none');
    expect(currentOutcome({ outcome: 'not-waiting', stage: 'waiting' }, state('ready', 'waiting'), false)).toBe('not-waiting');
  });

  test('a clean page with a stale dirty outcome shows no dirty line and an enabled button', () => {
    const outcome = currentOutcome({ outcome: 'blocked-dirty', stage: 'waiting' }, state('ready', 'waiting'), false);
    expect(offlineView(state('ready', 'waiting'), { dirty: false, outcome }).prompt).toEqual({ lines: [OFFLINE_COPY.updateReady, OFFLINE_COPY.updateReminder], action: 'update', disabled: false });
  });
});
