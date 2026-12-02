import { emptyLedger, type Ledger } from "./tracker";

export interface TrackerStorage {
  load(): Ledger;
  save(ledger: Ledger): void;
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
  save(ledger) {
    window.localStorage.setItem(key, JSON.stringify(ledger));
  },
};
