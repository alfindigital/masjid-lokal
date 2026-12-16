import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DomainError, Result } from '../domain/errors';
import type { Dataset } from '../domain/model';
import { issueOf, type StorageIssue } from '../features/status/storage-status';
import type { Repository } from '../storage/repository';
import { createApplication, type Application } from './application';

// Book state for the UI (TECH_SPEC §3.3 boot: persistent-ready / portable-ready
// / storage-blocked). Components receive the dataset and call commands through
// `run`; they never see the repository.
//
// T09: the last failed write (storage failure or stale tab) is kept as `issue`
// until a write or reload succeeds, so the status stays visible instead of
// living only in the form that failed. Reset and corrupt-store recovery may end
// with no book (phase 'empty').

export type BookState =
  | { phase: 'loading' }
  | { phase: 'failed'; error: DomainError }
  | { phase: 'empty' }
  | { phase: 'ready'; data: Dataset };

export interface BookActions {
  reload: () => Promise<Result<Dataset | null>>;
  createBook: (data: Dataset) => Promise<Result<Dataset>>;
  run: (command: (app: Application) => Promise<Result<Dataset>>) => Promise<Result<Dataset>>;
  /** A command that may leave no book (reset, corrupt-store recovery). */
  replaceBook: (command: (app: Application) => Promise<Result<Dataset | null>>) => Promise<Result<Dataset | null>>;
  /** A read through the facade (snapshot list/preview, preferences) that never changes the book state. */
  query: <T>(command: (app: Application) => Promise<Result<T>>) => Promise<Result<T>>;
}

function nextState(previous: BookState, loaded: Result<Dataset | null>): BookState {
  if (loaded.ok) return loaded.value === null ? { phase: 'empty' } : { phase: 'ready', data: loaded.value };
  return previous.phase === 'ready' ? previous : { phase: 'failed', error: loaded.error };
}

export function useBook(repository: Promise<Repository>): [BookState, BookActions, StorageIssue | null] {
  const application = useMemo(() => repository.then(createApplication), [repository]);
  const [state, setState] = useState<BookState>({ phase: 'loading' });
  const [issue, setIssue] = useState<StorageIssue | null>(null);

  const track = useCallback(<T,>(result: Result<T>): Result<T> => {
    if (result.ok) setIssue(null);
    else {
      const next = issueOf(result.error);
      if (next !== null) setIssue(next);
    }
    return result;
  }, []);

  const reload = useCallback(async () => {
    const app = await application;
    const loaded = track(await app.load());
    setState((previous) => nextState(previous, loaded));
    return loaded;
  }, [application, track]);

  const run = useCallback(async (command: (app: Application) => Promise<Result<Dataset>>) => {
    const result = track(await command(await application));
    if (result.ok) setState({ phase: 'ready', data: result.value });
    return result;
  }, [application, track]);

  const replaceBook = useCallback(async (command: (app: Application) => Promise<Result<Dataset | null>>) => {
    const result = track(await command(await application));
    if (result.ok) setState(result.value === null ? { phase: 'empty' } : { phase: 'ready', data: result.value });
    return result;
  }, [application, track]);

  const query = useCallback(async <T,>(command: (app: Application) => Promise<Result<T>>) => command(await application), [application]);

  const createBook = useCallback((data: Dataset) => run((app) => app.createBook(data)), [run]);

  useEffect(() => {
    let active = true;
    void application.then((app) => app.load()).then((loaded) => {
      if (active) setState((previous) => nextState(previous, loaded));
    });
    return () => { active = false; };
  }, [application]);

  const actions = useMemo(() => ({ reload, createBook, run, replaceBook, query }), [reload, createBook, run, replaceBook, query]);
  return [state, actions, issue];
}
