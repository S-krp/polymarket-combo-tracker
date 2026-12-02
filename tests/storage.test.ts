import assert from "node:assert/strict";
import test from "node:test";
import { localTrackerStorage } from "../lib/storage";
import type { Transfer } from "../lib/tracker";

test("updates from a stale tab preserve an intervening transfer and storage events refresh the ledger", () => {
  const values = new Map<string, string>();
  const windowStub = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
    },
  });
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: windowStub, configurable: true });
  try {
    let staleTab = localTrackerStorage.load();
    const unsubscribe = localTrackerStorage.subscribe(() => { staleTab = localTrackerStorage.load(); });
    const deposit: Transfer = { id: "deposit", kind: "deposit", amount: 20, at: "2026-10-01", method: "Bank" };
    const withdrawal: Transfer = { ...deposit, id: "withdrawal", kind: "withdrawal", amount: 5 };
    localTrackerStorage.update((ledger) => ({ ...ledger, transfers: [...ledger.transfers, deposit] }));
    assert.deepEqual(staleTab.transfers, []);
    localTrackerStorage.update((ledger) => ({ ...ledger, transfers: [...ledger.transfers, withdrawal] }));
    const [key] = values.keys();
    windowStub.dispatchEvent(Object.assign(new Event("storage"), { key }));
    assert.deepEqual(staleTab.transfers, [deposit, withdrawal]);
    unsubscribe();
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
