import { createContext, useCallback, useContext, useEffect, useId, useState } from 'react';

// App-wide editorDirty (T09; TECH_SPEC §3.3 "tidak auto reload ketika dirty", §5
// "prompt penutupan memakai editorDirty OR needsFileSave"). Every form or preview
// holding unsaved operator input reports itself here: entry form, setup shell,
// master forms, correction/adjustment dialogs, CSV import preview, restore and
// snapshot previews. The union feeds the beforeunload guard and the service-worker
// update gate. A source that unmounts stops counting.

export type DirtyReport = (source: string, dirty: boolean) => void;

export const DirtyContext = createContext<DirtyReport>(() => undefined);

/** Reports this component's unsaved input while it is mounted. */
export function useDirtySource(dirty: boolean): void {
  const report = useContext(DirtyContext);
  const source = useId();
  useEffect(() => {
    report(source, dirty);
    return () => { report(source, false); };
  }, [report, source, dirty]);
}

/** The registry the App owns: true while any source holds unsaved input. */
export function useDirtyRegistry(): { editorDirty: boolean; report: DirtyReport } {
  const [sources, setSources] = useState<ReadonlySet<string>>(() => new Set());
  const report = useCallback<DirtyReport>((source, dirty) => {
    setSources((previous) => {
      if (previous.has(source) === dirty) return previous;
      const next = new Set(previous);
      if (dirty) next.add(source);
      else next.delete(source);
      return next;
    });
  }, []);
  return { editorDirty: sources.size > 0, report };
}

/**
 * Asks the browser to confirm closing/reloading while `active`. Browsers may ignore
 * it (no user activation, mobile, discarded tabs), so it is a help, never a guarantee;
 * the visible status banner is the real warning.
 */
export function useBeforeUnload(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', guard);
    return () => { window.removeEventListener('beforeunload', guard); };
  }, [active]);
}
