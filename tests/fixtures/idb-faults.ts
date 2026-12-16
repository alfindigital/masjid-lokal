import type { BookTransaction, StoreName, TransactionFactory } from '../../src/storage/indexed-db';

// IndexedDB fault injection for integration tests (T03, reused by T06). Faults
// enter only through the adapter's `transaction` option; production code has
// no failure flags. fake-indexeddb does not simulate real eviction or disk
// pressure: quota is simulated by rejecting the write and aborting.

export interface Fault { store: StoreName; method: 'get' | 'put' | 'delete'; error: () => DOMException }

/** Wraps real transactions so the first matching write aborts the transaction and rejects. */
export function failingOn(fault: Fault): TransactionFactory {
  return <M extends IDBTransactionMode>(db: Parameters<TransactionFactory>[0], stores: StoreName[], mode: M) => {
    const tx = db.transaction(stores, mode);
    const wrapStore = (name: StoreName, store: object) => new Proxy(store, {
      get(target, prop) {
        if (name === fault.store && prop === fault.method) {
          return () => {
            tx.abort();
            return Promise.reject(fault.error());
          };
        }
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
    return new Proxy(tx, {
      get(target, prop) {
        if (prop === 'objectStore') return (name: StoreName) => wrapStore(name, target.objectStore(name));
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    }) as BookTransaction<M>;
  };
}

/**
 * Commit-time failure, the usual real-browser quota path: the request itself
 * succeeds, then the transaction aborts while committing, so the work returns
 * ok and only `tx.done` rejects (with `error`, as a browser reports it).
 * F4: writers put the small `active-meta` record before the active book, so in
 * the datasets store the abort follows the put of any key other than
 * `active-meta` (the last write); the meta write must be rolled back with it.
 */
export function abortAfterWrite(storeName: StoreName, error: () => DOMException): TransactionFactory {
  return <M extends IDBTransactionMode>(db: Parameters<TransactionFactory>[0], stores: StoreName[], mode: M) => {
    const tx = db.transaction(stores, mode);
    const done = tx.done.catch(() => { throw error(); });
    done.catch(() => undefined);
    const wrapStore = (name: StoreName, store: object) => new Proxy(store, {
      get(target, prop) {
        const value: unknown = Reflect.get(target, prop, target);
        if (typeof value !== 'function') return value;
        const method = (value as (...args: unknown[]) => Promise<unknown>).bind(target);
        if (name !== storeName || prop !== 'put') return method;
        return async (...args: unknown[]) => {
          const key = await method(...args);
          if (args[1] !== 'active-meta') tx.abort();
          return key;
        };
      },
    });
    return new Proxy(tx, {
      get(target, prop) {
        if (prop === 'done') return done;
        if (prop === 'objectStore') return (name: StoreName) => wrapStore(name, target.objectStore(name));
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    }) as BookTransaction<M>;
  };
}
