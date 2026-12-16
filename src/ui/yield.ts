// Minor 3 (final fix wave): lets a busy label ("Menyimpan…", "Memulihkan…") reach
// the screen before heavy synchronous work (domain validation, decode, digest)
// blocks the main thread. Resolves after the next animation frame plus a task, so
// the frame that shows the label is painted first. A hidden tab gets no animation
// frames, so a timer resolves it anyway: a save never waits on visibility.

const HIDDEN_TAB_FALLBACK_MS = 100;

export function yieldToPaint(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    setTimeout(finish, HIDDEN_TAB_FALLBACK_MS);
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { setTimeout(finish, 0); });
  });
}
