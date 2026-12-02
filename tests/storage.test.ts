import assert from "node:assert/strict";
import test from "node:test";
import { createLedgerSession, localTrackerStorage } from "../lib/storage";
import type { Combo, Ledger, Transfer } from "../lib/tracker";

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

test("a quota failure preserves the unsaved combo through a no-op quote poll and storage events", () => {
  const saved: Ledger = { combos: [], transfers: [] };
  let storageChanged = () => {};
  const session = createLedgerSession({
    load: () => saved,
    update(change) {
      if (change(saved) !== saved) throw new DOMException("Storage full", "QuotaExceededError");
      return saved;
    },
    subscribe(notify) {
      storageChanged = notify;
      return () => {};
    },
  });
  session.subscribe(() => assert.fail("Storage event replaced the unsaved ledger"));
  const combo: Combo = { id: "unsaved", title: "Unsaved", at: "2026-10-01", cost: 10, payout: 50, multiplier: 5, legs: [], sales: [] };
  const result = session.update((ledger) => ({ ...ledger, combos: [combo] }));
  assert.match(result.warning, /won't be saved/);
  assert.deepEqual(session.update((ledger) => ledger), result);
  storageChanged();
  assert.deepEqual(session.snapshot().ledger.combos, [combo]);
  assert.deepEqual(saved.combos, []);
});

test("a write after quota recovery saves pending changes and merges with the latest ledger", () => {
  let saved: Ledger = { combos: [], transfers: [] };
  let full = true;
  const storage = {
    load: () => saved,
    update(change: (ledger: Ledger) => Ledger) {
      const next = change(saved);
      if (full && next !== saved) throw new DOMException("Storage full", "QuotaExceededError");
      saved = next;
      return saved;
    },
    subscribe: () => () => {},
  };
  const session = createLedgerSession(storage);
  const entry: Transfer = { id: "pending", kind: "deposit", amount: 10, at: "2026-10-01", method: "Bank" };
  const add = (id: string) => (ledger: Ledger) => ({ ...ledger, transfers: [...ledger.transfers, { ...entry, id }] });
  assert.match(session.update(add("pending")).warning, /won't be saved/);
  assert.match(session.update(add("still-pending")).warning, /won't be saved/);
  assert.deepEqual(saved.transfers, []);

  full = false;
  storage.update(add("other-tab"));
  assert.equal(session.update(add("after-recovery")).warning, "");
  session.update(add("normal-write"));
  assert.deepEqual(createLedgerSession(storage).snapshot().ledger.transfers.map(({ id }) => id),
    ["other-tab", "pending", "still-pending", "after-recovery", "normal-write"]);
});
