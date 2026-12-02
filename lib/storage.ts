import { emptyLedger, type Ledger } from "./tracker";

export interface TrackerStorage {
  load(): Ledger;
  update(change: (ledger: Ledger) => Ledger): Ledger;
  subscribe(change: () => void): () => void;
}

const key = "polymarket-combo-tracker:v1";

export function createLedgerSession(storage: TrackerStorage) {
  const loadError = "Browser storage could not be loaded. Changes aren't saved yet.";
  const saveError = "Browser storage is unavailable or full. Changes won't be saved until storage is available.";
  let ledger = emptyLedger;
  let warning = "";
  const pending: ((ledger: Ledger) => Ledger)[] = [];
  function load() {
    try {
      ledger = storage.load();
      warning = "";
    }
    catch { warning = loadError; }
  }
  const snapshot = () => ({ ledger, warning });
  load();
  return {
    snapshot,
    update(change: (ledger: Ledger) => Ledger) {
      let base = ledger;
      let next: Ledger | undefined;
      try {
        ledger = storage.update((current) => {
          base = pending.reduce((latest, apply) => apply(latest), current);
          next = change(base);
          return next;
        });
        pending.length = 0;
        warning = "";
      } catch {
        ledger = next ?? change(base);
        if (ledger !== base) pending.push(change);
        warning = saveError;
      }
      return snapshot();
    },
    subscribe(notify: (state: ReturnType<typeof snapshot>) => void) {
      return storage.subscribe(() => {
        if (pending.length) return;
        load();
        notify(snapshot());
      });
    },
  };
}

export const localTrackerStorage: TrackerStorage = {
  load() {
    const stored = window.localStorage.getItem(key);
    if (!stored) return emptyLedger;
    const value = JSON.parse(stored);
    if (!Array.isArray(value?.combos) || !Array.isArray(value?.transfers)) throw new Error("Invalid tracker data");
    return value as Ledger;
  },
  update(change) {
    const current = this.load();
    const next = change(current);
    if (next !== current) window.localStorage.setItem(key, JSON.stringify(next));
    return next;
  },
  subscribe(change) {
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) change();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  },
};
