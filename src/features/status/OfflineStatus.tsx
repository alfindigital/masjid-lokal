import { useEffect, useState, useSyncExternalStore } from 'react';
import type { OfflineController } from '../../offline/register';
import { currentOutcome, offlineView, type OfflineView, type RecordedOutcome } from './offline-view';

// PWA offline readiness and shell update prompt (T08; DESIGN_SPEC §6 "PWA siap",
// TECH_SPEC §3.3). Copy comes from the pure offlineView model; the ready line appears
// only when the controller reports a verified, controlling worker. An update waits for
// the user's choice after a backup reminder and is refused while the page is dirty
// (T09: `dirty` is the app-wide editorDirty signal). A click outcome is shown only
// while it still describes the state (currentOutcome).

const TONE_CLASS: Record<OfflineView['readiness']['tone'], string> = {
  muted: 'muted',
  info: 'banner banner-info',
  warning: 'banner banner-warning',
};

interface OfflineStatusProps {
  offline: OfflineController;
  /** editorDirty OR needsFileSave of the current view (TECH_SPEC §5). */
  dirty: boolean;
}

export function OfflineStatus({ offline, dirty }: OfflineStatusProps) {
  const state = useSyncExternalStore(offline.subscribe, offline.getState);
  const [recorded, setRecorded] = useState<RecordedOutcome>({ outcome: 'none', stage: 'none' });
  useEffect(() => { offline.setDirty(dirty); }, [offline, dirty]);
  const view = offlineView(state, { dirty, outcome: currentOutcome(recorded, state, dirty) });
  const choose = () => {
    const stage = state.update;
    if (view.prompt?.action === 'reload') {
      setRecorded({ outcome: offline.reloadNow() ? 'none' : 'reload-refused', stage });
      return;
    }
    const decision = offline.requestUpdate();
    setRecorded({ outcome: decision === 'activate' ? 'none' : decision, stage });
  };
  return (
    <>
      <div role="status" className="status-region">
        <p className={TONE_CLASS[view.readiness.tone]} data-testid="offline-readiness">{view.readiness.text}</p>
      </div>
      {view.prompt === null ? null : (
        <section className="banner banner-warning" aria-label="Pembaruan aplikasi">
          {view.prompt.lines.map((line) => <p key={line}>{line}</p>)}
          {view.prompt.action === null ? null : (
            <button type="button" className="button-secondary" disabled={view.prompt.disabled} onClick={choose}>
              {view.prompt.action === 'reload' ? 'Muat ulang' : 'Perbarui aplikasi'}
            </button>
          )}
        </section>
      )}
    </>
  );
}
