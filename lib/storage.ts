import { emptyLedger, type Ledger } from "./tracker";

export interface TrackerStorage {
  load(): Ledger;
  update(change: (ledger: Ledger) => Ledger): Ledger;
  subscribe(change: () => void): () => void;
}

const key = "polymarket-combo-tracker:v1";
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
