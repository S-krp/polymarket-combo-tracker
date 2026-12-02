"use client";

import { Link2, Plus, Trash2 } from "lucide-react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { payoutForCost, type PayoutField } from "@/lib/payout";
import type { Combo, ImportPreview, Leg, Market, Transfer } from "@/lib/tracker";

export async function request<T>(route: string, data: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(route, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Could not reach Polymarket.");
  return result;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

function newLeg(): Leg {
  return { id: crypto.randomUUID(), name: "", pick: "", buyPrice: null };
}

function LegEditor({ leg, index, onChange, remove }: {
  leg: Leg; index: number; onChange: (leg: Leg) => void; remove?: () => void;
}) {
  const [link, setLink] = useState("");
  const [markets, setMarkets] = useState<Market[]>([]);
  const [marketIndex, setMarketIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [buyPrice, setBuyPrice] = useState(leg.buyPrice === null ? "" : String(Number((leg.buyPrice * 100).toFixed(2))));
  const market = markets[marketIndex];

  async function lookup() {
    setBusy(true);
    setError("");
    try {
      const { markets } = await request<{ markets: Market[] }>("/api/markets", { link });
      setMarkets(markets);
      setMarketIndex(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Market lookup failed.");
    } finally { setBusy(false); }
  }

  function select(next: Market, pick: string) {
    onChange({
      ...leg, name: next.name, pick, market: { venue: next.venue, slug: next.slug, eventSlug: next.eventSlug },
      quote: next.outcomes.find((entry) => entry.pick === pick)?.quote,
    });
  }

  return <fieldset className="leg-editor">
    <legend>Leg {index + 1}</legend>
    {remove && <button className="icon-button remove-leg" type="button" aria-label={"Remove leg " + (index + 1)} onClick={remove}><Trash2 size={16} /></button>}
    <div className="form-grid">
      <Field label="Market name"><input required value={leg.name} maxLength={240} onChange={(e) => onChange({ ...leg, market: undefined, quote: undefined, name: e.target.value })} /></Field>
      <Field label="Pick"><input required value={leg.pick} maxLength={120} onChange={(e) => onChange({ ...leg, market: undefined, quote: undefined, pick: e.target.value })} /></Field>
      <Field label="Price at buy (¢)"><input type="number" inputMode="decimal" min="0.01" max="100" step="0.01" value={buyPrice} onChange={(e) => {
        setBuyPrice(e.target.value);
        onChange({ ...leg, buyPrice: e.target.value ? Number(e.target.value) / 100 : null });
      }} /></Field>
    </div>
    <details>
      <summary>{leg.market ? "Public market linked" : "Link a market for live tracking (optional)"}</summary>
      <div className="inline-form">
        <input type="text" inputMode="url" aria-label="Individual market link" placeholder="Polymarket market link" value={link} onChange={(e) => setLink(e.target.value)} />
        <button type="button" className="button secondary" disabled={busy || !link.trim()} onClick={lookup}>{busy ? "Finding…" : "Find market"}</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {market && <div className="form-grid">
        <Field label="Public market"><select value={marketIndex} onChange={(e) => setMarketIndex(Number(e.target.value))}>{markets.map((entry, i) => <option key={entry.slug} value={i}>{entry.name}</option>)}</select></Field>
        <Field label="Public outcome"><select value={leg.market?.slug === market.slug ? leg.pick : ""} onChange={(e) => { if (e.target.value) select(market, e.target.value); }}>
          <option value="">Choose outcome</option>{market.outcomes.map(({ pick }) => <option key={pick}>{pick}</option>)}
        </select></Field>
      </div>}
    </details>
  </fieldset>;
}

export function AddCombo({ save, close }: { save: (combo: Combo) => void; close: () => void }) {
  const [mode, setMode] = useState<"link" | "manual">("link");
  const [link, setLink] = useState("");
  const [source, setSource] = useState<string>();
  const [title, setTitle] = useState("");
  const [legs, setLegs] = useState<Leg[]>(() => [newLeg(), newLeg()]);
  const [cost, setCost] = useState("");
  const [{ value: payout }, setPayout] = useState<PayoutField>({ value: "" });
  const [multiplier, setMultiplier] = useState<number>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pendingImport = useRef<AbortController>(null);
  const priceProduct = legs.reduce((product, leg) => product * (leg.buyPrice ?? 0), 1);
  const estimatedPayout = priceProduct > 0 && Number(cost) > 0 ? Number((Number(cost) / priceProduct).toFixed(2)) : undefined;

  function clearPreview() {
    if (!source) return;
    setSource(undefined);
    setLegs([newLeg(), newLeg()]);
    setCost("");
    setPayout({ value: "" });
    setMultiplier(undefined);
  }

  function changeLink(value: string) {
    if (value === link) return;
    pendingImport.current?.abort();
    pendingImport.current = null;
    setBusy(false);
    setError("");
    clearPreview();
    setLink(value);
  }

  async function load(event: FormEvent) {
    event.preventDefault();
    pendingImport.current?.abort();
    const controller = new AbortController();
    pendingImport.current = controller;
    setError("");
    setBusy(true);
    try {
      const result = await request<ImportPreview>("/api/combo", { link }, controller.signal);
      if (controller.signal.aborted) return;
      setLegs(result.legs.map((leg) => ({ ...leg, id: crypto.randomUUID() })));
      setSource(link.trim());
      setCost(result.cost?.toFixed(2) ?? "");
      setPayout({ value: result.payout?.toFixed(2) ?? "" });
      setMultiplier(result.multiplier);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Import failed.");
    } finally {
      if (!controller.signal.aborted) {
        pendingImport.current = null;
        setBusy(false);
      }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const stake = Number(cost);
    const gross = payout ? Number(payout) : estimatedPayout ?? 0;
    if (!Number.isFinite(stake) || !Number.isFinite(gross) || stake <= 0 || gross < stake
      || legs.some((leg) => !leg.name.trim() || !leg.pick.trim())) {
      setError("Enter a positive cost, a payout at least as large as the cost, and every pick.");
      return;
    }
    save({
      id: crypto.randomUUID(), at: new Date().toISOString(), cost: stake, payout: gross, multiplier: gross / stake,
      title: title.trim() || legs.map((leg) => leg.pick.trim()).join(" + "),
      legs: legs.map((leg) => ({ ...leg, name: leg.name.trim(), pick: leg.pick.trim() })), sales: [], source,
    });
  }

  const imported = mode === "link" && Boolean(source);
  const comboName = <Field label="Combo name (optional)"><input name="title" maxLength={120} placeholder="e.g. Sunday slate" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>;
  const legEditors = legs.map((leg, index) => <LegEditor key={leg.id} leg={leg} index={index}
    onChange={(next) => setLegs((items) => items.map((item) => item.id === next.id ? next : item))}
    remove={legs.length > 2 ? () => setLegs((items) => items.filter((item) => item.id !== leg.id)) : undefined} />);
  const addLeg = <button type="button" className="button secondary" disabled={legs.length >= 30} onClick={() => setLegs([...legs, newLeg()])}><Plus size={16} /> Add leg</button>;

  return <section className="panel editing" aria-label="Add combo">
    <div className="section-heading"><h2>Add a combo</h2><button className="text-button" type="button" onClick={close}>Cancel</button></div>
    <div className="segmented" aria-label="Add mode">
      <button type="button" aria-pressed={mode === "link"} onClick={() => { setMode("link"); setError(""); }}><Link2 size={16} /> Share link</button>
      <button type="button" aria-pressed={mode === "manual"} onClick={() => { setMode("manual"); setError(""); }}>Manual entry</button>
    </div>
    {mode === "link" && <form onSubmit={load} className="form-stack">
      <Field label="Polymarket combo share link"><input type="url" required value={link} maxLength={20_000} placeholder="https://polymarket.com/…" onChange={(e) => changeLink(e.target.value)} /></Field>
      <button className="button secondary" disabled={busy}>{busy ? "Reading public data…" : "Load legs"}</button>
    </form>}
    {error && <p role="alert" className="error">{error}</p>}
    {(source || mode === "manual") && <form onSubmit={submit} className="form-stack">
      {imported ? <p className="muted">{legs.length} legs imported. {multiplier
        ? "Only Cost is needed. Full payout is calculated from the shared multiplier."
        : "Enter Cost and Full payout."}</p> : comboName}
      <div className="form-grid">
        <Field label="Cost ($)"><input type="number" min="0.01" step="0.01" inputMode="decimal" required value={cost} onChange={(e) => {
          const value = e.target.value;
          setCost(value);
          setPayout((current) => payoutForCost(current, value, multiplier));
        }} /></Field>
        <Field label="Full payout ($)"><input type="number" min="0.01" step="0.01" inputMode="decimal" required={!estimatedPayout} placeholder={estimatedPayout?.toFixed(2)} value={payout} onChange={(e) => setPayout({ value: e.target.value, manual: true })} /></Field>
      </div>
      {estimatedPayout && !payout && <p className="muted">Estimated from buy prices; enter the actual payout if known.</p>}
      {imported ? <details key={source} onInvalidCapture={(event) => { event.currentTarget.open = true; }}>
        <summary className="text-button">Add buy prices (optional)</summary>
        <div className="form-stack">
          {comboName}
          {legEditors}
          {addLeg}
        </div>
      </details> : legEditors}
      <div className="actions">
        {!imported && addLeg}
        <button className="button primary">Save combo</button>
      </div>
    </form>}
  </section>;
}

function dateTime() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function SaleForm({ historical, save }: { historical: boolean; save: (amount: number, share: number, at: string) => boolean }) {
  const [error, setError] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const at = new Date(String(form.get("at")));
    const amount = Number(form.get("amount"));
    const share = Number(form.get("share")) / 100;
    if (Number.isFinite(amount) && amount > 0 && share > 0 && share <= 1 && Number.isFinite(at.getTime())) {
      if (save(amount, share, at.toISOString())) event.currentTarget.reset();
      else setError("The cash-out must be no later than settlement, and the combo must have unsold exposure.");
    }
  }
  return <form onSubmit={submit} className="form-stack inset-form">
    {historical && <p className="muted">Enter a cash-out that took place before the combo closed.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="form-grid">
      <Field label="Amount received ($)"><input type="number" name="amount" min="0.01" step="0.01" inputMode="decimal" required /></Field>
      <Field label="% of remaining position sold"><input type="number" name="share" min="0.01" max="100" step="0.01" inputMode="decimal" required /></Field>
      <Field label="Cash-out time"><input type="datetime-local" name="at" defaultValue={historical ? undefined : dateTime()} required /></Field>
    </div>
    <button className="button secondary">Record cash-out</button>
  </form>;
}

export function TransferForm({ save }: { save: (entry: Transfer) => void }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const at = new Date(String(form.get("at")) + "T12:00:00");
    const amount = Number(form.get("amount"));
    const method = String(form.get("method") ?? "").trim();
    if (Number.isFinite(amount) && amount > 0 && method && Number.isFinite(at.getTime())) {
      save({ id: crypto.randomUUID(), kind: form.get("kind") === "withdrawal" ? "withdrawal" : "deposit", amount, at: at.toISOString(), method });
      event.currentTarget.reset();
    }
  }
  return <form onSubmit={submit} className="form-stack inset-form">
    <div className="form-grid">
      <Field label="Type"><select name="kind"><option value="deposit">Deposit</option><option value="withdrawal">Withdrawal</option></select></Field>
      <Field label="Amount ($)"><input type="number" name="amount" min="0.01" step="0.01" inputMode="decimal" required /></Field>
      <Field label="Date"><input type="date" name="at" defaultValue={dateTime().slice(0, 10)} required /></Field>
      <Field label="Method"><input name="method" required maxLength={80} placeholder="Bank transfer, card, …" /></Field>
    </div>
    <button className="button primary">Record transfer</button>
  </form>;
}
