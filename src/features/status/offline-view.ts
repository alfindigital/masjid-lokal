import type { OfflineState, UpdateStage } from '../../offline/update';

// Pure view model for OfflineStatus (T08; DESIGN_SPEC §6 "PWA siap", TECH_SPEC §3.3).
// Every readiness/update state maps to copy that states what actually happened.

export const OFFLINE_COPY = {
  checking: 'Menyiapkan agar bisa dipakai tanpa internet…',
  ready: 'Bisa dipakai tanpa internet di perangkat ini.',
  failed: 'Belum bisa dipakai tanpa internet di perangkat ini. Buka lagi saat ada internet untuk mencoba lagi.',
  unsupported: 'Browser ini tidak menyimpan aplikasi untuk dipakai tanpa internet. Untuk tanpa internet, pakai file offline.',
  reloadNeeded: 'Halaman ini dimuat ulang paksa, jadi penyimpanan offline tidak dipakai. Muat ulang halaman seperti biasa agar bisa dipakai tanpa internet.',
  updateReady: 'Versi baru aplikasi siap dipasang.',
  updateReminder: 'Simpan cadangan dulu di menu Data, lalu pilih Perbarui aplikasi. Halaman akan dimuat ulang.',
  dirtyUpdate: 'Ada catatan di formulir yang belum disimpan. Simpan atau kosongkan dulu sebelum memperbarui.',
  notWaiting: 'Versi baru ini tidak lagi menunggu dipasang. Muat ulang halaman setelah catatanmu disimpan untuk memeriksa lagi.',
  activating: 'Memperbarui aplikasi…',
  updatedElsewhere: 'Aplikasi sudah diperbarui di tab lain. Muat ulang halaman ini setelah catatanmu disimpan.',
  activatedHere: 'Versi baru sudah dipasang, tetapi halaman ini tidak dimuat ulang karena ada catatan yang belum disimpan. Muat ulang setelah catatanmu disimpan.',
  dirtyReload: 'Ada catatan di formulir yang belum disimpan. Simpan atau kosongkan dulu sebelum memuat ulang.',
} as const;

/** Result of the user's last click on the prompt button. */
export type PromptOutcome = 'none' | 'blocked-dirty' | 'not-waiting' | 'reload-refused';

/** A click outcome together with the update stage it was produced in. */
export interface RecordedOutcome { outcome: PromptOutcome; stage: UpdateStage }

/**
 * T09: a recorded outcome is shown only while it still describes the state: a dirty
 * refusal ends when the page is clean, and every outcome ends when the stage changes.
 */
export function currentOutcome(recorded: RecordedOutcome, state: OfflineState, dirty: boolean): PromptOutcome {
  if (recorded.stage !== state.update) return 'none';
  if ((recorded.outcome === 'blocked-dirty' || recorded.outcome === 'reload-refused') && !dirty) return 'none';
  return recorded.outcome;
}

export interface OfflineView {
  readiness: { text: string; tone: 'muted' | 'info' | 'warning' };
  prompt: { lines: string[]; action: 'update' | 'reload' | null; disabled: boolean } | null;
}

const READINESS: Record<OfflineState['readiness'], OfflineView['readiness']> = {
  checking: { text: OFFLINE_COPY.checking, tone: 'muted' },
  ready: { text: OFFLINE_COPY.ready, tone: 'info' },
  failed: { text: OFFLINE_COPY.failed, tone: 'warning' },
  unsupported: { text: OFFLINE_COPY.unsupported, tone: 'warning' },
  'reload-needed': { text: OFFLINE_COPY.reloadNeeded, tone: 'warning' },
};

function prompt(state: OfflineState, dirty: boolean, outcome: PromptOutcome): OfflineView['prompt'] {
  switch (state.update) {
    case 'none':
      return null;
    case 'activating':
      return { lines: [OFFLINE_COPY.activating], action: null, disabled: true };
    case 'waiting': {
      const lines: string[] = [OFFLINE_COPY.updateReady, OFFLINE_COPY.updateReminder];
      if (dirty || outcome === 'blocked-dirty') lines.push(OFFLINE_COPY.dirtyUpdate);
      else if (outcome === 'not-waiting') lines.push(OFFLINE_COPY.notWaiting);
      return { lines, action: 'update', disabled: dirty };
    }
    case 'updated-elsewhere':
    case 'activated-here': {
      const lines: string[] = [state.update === 'activated-here' ? OFFLINE_COPY.activatedHere : OFFLINE_COPY.updatedElsewhere];
      if (dirty || outcome === 'reload-refused') lines.push(OFFLINE_COPY.dirtyReload);
      return { lines, action: 'reload', disabled: dirty };
    }
  }
}

export function offlineView(state: OfflineState, { dirty, outcome }: { dirty: boolean; outcome: PromptOutcome }): OfflineView {
  return { readiness: READINESS[state.readiness], prompt: prompt(state, dirty, outcome) };
}
