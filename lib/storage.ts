import { emptyLedger, type Ledger } from "./tracker";

export interface TrackerStorage {
  load(): Ledger;
  update(change: (ledger: Ledger) => Ledger): Ledger;
  subscribe(change: () => void): () => void;
}

const key = "polymarket-combo-tracker:v1";

export function createLedgerSession(storage: TrackerStorage) {
  const loadError = "Browser storage could not be loaded. Changes in this tab won't be saved.";
  const saveError = "Browser storage is unavailable or full. Changes in this tab won't be saved.";
  let ledger = emptyLedger;
  let warning = "";
  function load() {
    try { ledger = storage.load(); }
    catch { warning = loadError; }
  }
  const snapshot = () => ({ ledger, warning });
  load();
  return {
    snapshot,
    update(change: (ledger: Ledger) => Ledger) {
      if (warning) ledger = change(ledger);
      else {
        let next: Ledger | undefined;
        try { ledger = storage.update((current) => next = change(current)); }
        catch {
          ledger = next ?? change(ledger);
          warning = saveError;
        }
      }
      return snapshot();
    },
    subscribe(notify: (state: ReturnType<typeof snapshot>) => void) {
      return storage.subscribe(() => {
        if (warning) return;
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
