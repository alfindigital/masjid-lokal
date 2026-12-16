// Offline readiness and shell update state (T08, TECH_SPEC §3.3), pure and unit-tested.
//
// Readiness: "ready" only after the page is controlled by the worker AND that worker
// verified every cached byte; navigator.onLine is never evidence.
// Update: waiting → the user chooses (after a backup reminder) → activating → reload.
// Nothing activates by itself, and a dirty page is never reloaded automatically.

/** reload-needed: a worker is active but does not control this page (hard reload bypassed it). */
export type Readiness = 'checking' | 'ready' | 'failed' | 'unsupported' | 'reload-needed';
/** activated-here: this tab chose the update but stayed (dirty) when the new worker took over. */
export type UpdateStage = 'none' | 'waiting' | 'activating' | 'updated-elsewhere' | 'activated-here';

export interface OfflineState { readiness: Readiness; update: UpdateStage }

export const INITIAL_OFFLINE_STATE: OfflineState = { readiness: 'checking', update: 'none' };

export type OfflineEvent =
  | { type: 'unsupported' }
  | { type: 'verified' }
  | { type: 'verify-failed' }
  | { type: 'uncontrolled' }
  | { type: 'update-waiting' }
  | { type: 'update-failed' }
  | { type: 'activation-started' }
  | { type: 'controller-changed'; requestedHere: boolean };

export function offlineReducer(state: OfflineState, event: OfflineEvent): OfflineState {
  if (state.readiness === 'unsupported') return state;
  switch (event.type) {
    case 'unsupported':
      return { readiness: 'unsupported', update: 'none' };
    case 'verified':
      return { ...state, readiness: 'ready' };
    case 'verify-failed':
      return { ...state, readiness: 'failed' };
    case 'uncontrolled':
      return state.readiness === 'checking' ? { ...state, readiness: 'reload-needed' } : state;
    case 'update-waiting':
      return state.update === 'none' ? { ...state, update: 'waiting' } : state;
    case 'update-failed':
      // Nothing new to offer; the controller re-verifies the old cache right after.
      return state;
    case 'activation-started':
      return state.update === 'waiting' ? { ...state, update: 'activating' } : state;
    case 'controller-changed':
      return { ...state, update: event.requestedHere ? 'activated-here' : 'updated-elsewhere' };
  }
}

export type ActivationDecision = 'activate' | 'blocked-dirty' | 'not-waiting';

/** The user pressed "Perbarui aplikasi": activate only a waiting worker on a clean page. */
export function decideActivation(state: OfflineState, dirty: boolean): ActivationDecision {
  if (state.update !== 'waiting') return 'not-waiting';
  return dirty ? 'blocked-dirty' : 'activate';
}

/** A new worker took control: reload only when this tab asked for it and is still clean. */
export function decideOnControllerChange({ requestedHere, dirty }: { requestedHere: boolean; dirty: boolean }): 'reload' | 'stay' {
  return requestedHere && !dirty ? 'reload' : 'stay';
}
