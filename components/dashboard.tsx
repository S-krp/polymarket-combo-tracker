"use client";

import { Activity, ArrowDownLeft, ArrowUpRight, ChartNoAxesColumnIncreasing, Clock3, Layers3, Plus, RefreshCw, WalletCards } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { localTrackerStorage } from "@/lib/storage";
import {
  emptyLedger, ledgerTotals, legStatus, refreshInterval, summarize,
  type CashOut, type Combo, type ComboStatus, type Ledger, type Leg, type LegStatus, type Market, type MarketRef,
} from "@/lib/tracker";
import { AddCombo, request, SaleForm, TransferForm } from "./forms";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const stamp = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const money = (n: number) => usd.format(n);
const signed = (n: number) => n > 0 ? "+" + money(n) : money(n);
const tone = (n: number) => n < 0 ? "down" : n > 0 ? "up" : "";
const percent = (n: number) => new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 }).format(n);
const marketKey = ({ venue, slug }: MarketRef) => venue + ":" + slug;

function Metric({ label, value, color }: { label: string; value: string; color?: string }) {
  return <div className="metric"><dt>{label}</dt><dd className={color}>{value}</dd></div>;
}

function Status({ status }: { status: LegStatus | ComboStatus }) {
  return <span className={"status " + status}><span></span>{status}</span>;
}

function ComboCard({ combo, saveSale, setStatus }: {
  combo: Combo;
  saveSale: (sale: CashOut) => void;
  setStatus: (leg: Leg, status: LegStatus) => void;
}) {
  const result = summarize(combo);
  const [sale, setSale] = useState(false);
  return <article className="panel combo-card">
    <div className="section-heading card-heading">
      <div><p className="eyebrow">{combo.legs.length} LEG COMBO · {date.format(new Date(combo.at))}</p><h3>{combo.title}</h3></div>
      <Status status={result.status} />
    </div>
    {result.killedBy && <p className="killed"><strong>Eliminated by</strong> {result.killedBy.pick} · {result.killedBy.name}</p>}
    <dl className="metrics card-metrics">
      <Metric label="Cost" value={money(combo.cost)} />
      <Metric label="Est. cash-out" value={result.cashOut === null ? "—" : money(result.cashOut)} color={result.status === "alive" ? "accent" : undefined} />
      <Metric label="Full payout" value={money(combo.payout)} />
      <Metric label="Multiplier" value={Number(combo.multiplier.toFixed(2)) + "×"} />
    </dl>
    <div className="leg-heading"><strong>Selections</strong><span>{result.won}/{combo.legs.length} won</span></div>
    <ul className="legs">
      {combo.legs.map((leg) => <li key={leg.id} className="leg">
        <div className="leg-main"><div><strong>{leg.pick}</strong><p>{leg.name}</p></div><Status status={legStatus(leg)} /></div>
        <div className="leg-meta">
          <span>Buy <b>{leg.buyPrice === null ? "—" : Number((leg.buyPrice * 100).toFixed(2)) + "¢"}</b></span>
          <span>Implied <b>{leg.quote?.probability == null ? "—" : percent(leg.quote.probability)}</b></span>
          {(leg.quote?.score || leg.quote?.phase) && <span className="score">{[leg.quote.score, leg.quote.phase].filter(Boolean).join(" · ")}</span>}
        </div>
        {!leg.market && <label className="manual-status">Manual status <select value={legStatus(leg)} onChange={(e) => setStatus(leg, e.target.value as LegStatus)} aria-label={"Status for " + leg.pick}>
          <option value="pending">Pending</option><option value="live">Live</option><option value="won">Won</option><option value="lost">Lost</option>
        </select></label>}
      </li>)}
    </ul>
    <div className="combo-footer">
      {Number.isFinite(result.next) && result.status === "alive" && <p className="muted next-event"><Clock3 size={15} /> Next leg: {stamp.format(new Date(result.next))}</p>}
      <dl className="metrics footer-metrics">
        <Metric label="Remaining exposure" value={percent(result.status === "alive" ? result.remaining : 0)} />
        <Metric label="Open cost basis" value={money(result.openBasis)} />
        <Metric label="Realized sale P&L" value={signed(result.salePnL)} color={tone(result.salePnL)} />
        {result.profit !== null && <Metric label="Combo P&L" value={signed(result.profit)} color={tone(result.profit)} />}
      </dl>
      {combo.sales.length > 0 && <ul className="entries sale-entries">{[...combo.sales].sort((a, b) => b.at.localeCompare(a.at)).map((entry) =>
        <li key={entry.id}><span>Sold {percent(entry.share)} of remainder <small>{stamp.format(new Date(entry.at))}</small></span><strong className="up">{signed(entry.amount)}</strong></li>
      )}</ul>}
      {result.status === "alive" && (sale
        ? <><SaleForm save={(amount, share, at) => { saveSale({ id: crypto.randomUUID(), amount, share, at }); setSale(false); }} /><button type="button" className="text-button" onClick={() => setSale(false)}>Cancel cash-out</button></>
        : <button className="button secondary" type="button" onClick={() => setSale(true)}>Log cash-out</button>)}
    </div>
  </article>;
}

function Empty({ icon, title, detail, action }: { icon: React.ReactNode; title: string; detail: string; action?: () => void }) {
  return <div className="panel empty">
    <div className="empty-icon">{icon}</div><h3>{title}</h3><p>{detail}</p>
    {action && <button type="button" className="button primary" onClick={action}><Plus size={16} /> Add a combo</button>}
  </div>;
}

function initial() {
  try { return { ledger: localTrackerStorage.load(), warning: "" }; }
  catch { return { ledger: emptyLedger, warning: "Browser storage could not be loaded. Changes may not survive a reload." }; }
}

function DashboardContent() {
  const [{ ledger: first, warning: loadWarning }] = useState(initial);
  const [ledger, setLedger] = useState(first);
  const [saveWarning, setSaveWarning] = useState("");
  const warning = saveWarning || loadWarning;
  const [editing, setEditing] = useState(false);
  const [addingTransfer, setAddingTransfer] = useState(false);
  const [tab, setTab] = useState<"open" | "history" | "ledger">("open");
  const [refresh, setRefresh] = useState(0);
  const [sync, setSync] = useState<{ at: string; unavailable: number }>();
  const totals = ledgerTotals(ledger);
  const alive = ledger.combos.filter((combo) => summarize(combo).status === "alive")
    .sort((a, b) => summarize(a).next - summarize(b).next || b.at.localeCompare(a.at));
  const history = ledger.combos.filter((combo) => summarize(combo).status !== "alive")
    .sort((a, b) => b.at.localeCompare(a.at));
  const refs = new Map(alive.flatMap(({ legs }) => legs.flatMap((leg) => {
    if (!leg.market || legStatus(leg) === "won" || legStatus(leg) === "lost") return [];
    return [[marketKey(leg.market), leg.market] as const];
  })));
  const refsJson = JSON.stringify([...refs.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, ref]) => ref));
  const pollMs = refreshInterval(alive);

  const updateLedger = useCallback((change: (ledger: Ledger) => Ledger) => {
    try { setLedger(localTrackerStorage.update(change)); }
    catch {
      setLedger(change);
      setSaveWarning("Browser storage is unavailable or full. Changes may not survive a reload.");
    }
  }, []);

  useEffect(() => localTrackerStorage.subscribe(() => {
    try { setLedger(localTrackerStorage.load()); }
    catch { setSaveWarning("Browser storage could not be loaded. Changes may not survive a reload."); }
  }), []);

  useEffect(() => {
    const refs: MarketRef[] = JSON.parse(refsJson);
    if (!refs.length) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const requests = [];
      for (let i = 0; i < refs.length; i += 20) requests.push(request<{ markets: Market[]; unavailable: number }>(
        "/api/markets", { refs: refs.slice(i, i + 20) }, controller.signal,
      ));
      const batches = await Promise.allSettled(requests);
      if (controller.signal.aborted) return;
      const markets = new Map(batches.flatMap((result) => result.status === "fulfilled" ?
        result.value.markets.map((market) => [marketKey(market), market] as const) : []));
      updateLedger((current) => {
        let changed = false;
        const combos = current.combos.map((combo) => {
          if (summarize(combo).status !== "alive") return combo;
          const legs = combo.legs.map((leg) => {
            if (!leg.market || legStatus(leg) === "won" || legStatus(leg) === "lost") return leg;
            const quote = markets.get(marketKey(leg.market))?.outcomes.find((entry) => entry.pick === leg.pick)?.quote;
            if (!quote || (leg.quote && quote.checkedAt <= leg.quote.checkedAt)) return leg;
            changed = true;
            return { ...leg, quote };
          });
          return { ...combo, legs };
        });
        return changed ? { ...current, combos } : current;
      });
      setSync({ at: new Date().toISOString(), unavailable: refs.length - markets.size });
      timer = setTimeout(poll, pollMs);
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [refsJson, pollMs, refresh, updateLedger]);

  function changeCombo(id: string, change: (combo: Combo) => Combo) {
    updateLedger((current) => ({ ...current, combos: current.combos.map((combo) => combo.id === id ? change(combo) : combo) }));
  }

  function renderCombo(combo: Combo) {
    return <ComboCard key={combo.id} combo={combo}
      saveSale={(sale) => changeCombo(combo.id, (combo) => summarize(combo).status === "alive" ? { ...combo, sales: [...combo.sales, sale] } : combo)}
      setStatus={(leg, status) => changeCombo(combo.id, (combo) => ({
        ...combo, legs: combo.legs.map((item) => item.id === leg.id && !item.market ? {
          ...item, quote: { status, probability: status === "won" ? 1 : status === "lost" ? 0 : null, checkedAt: new Date().toISOString() },
        } : item),
      }))} />;
  }

  return <>
    <header className="site-header"><div className="shell header-inner">
      <Link href="/" className="brand"><span className="brand-icon"><Layers3 size={21} /></span><span>Combo<span className="accent">Track</span></span></Link>
      <span className="public-label"><span></span> Public data only</span>
    </div></header>
    <main className="shell">
      <section className="hero">
        <div><p className="eyebrow"><Activity size={15} /> POLYMARKET POSITION TRACKER</p><h1>Combo dashboard</h1><p>Follow every leg, log cash-outs, and see how your positions are doing.</p></div>
        <button type="button" className="button primary" onClick={() => setEditing(!editing)} aria-expanded={editing}><Plus size={19} /> Add combo</button>
      </section>
      {warning && <p className="error" role="alert">{warning}</p>}
      {editing && <AddCombo close={() => setEditing(false)} save={(combo) => {
        updateLedger((current) => ({ ...current, combos: [combo, ...current.combos] }));
        setEditing(false);
        setTab(summarize(combo).status === "alive" ? "open" : "history");
      }} />}
      <dl className="panel metrics overview" aria-label="Lifetime summary">
        <Metric label="Total staked" value={money(totals.staked)} />
        <Metric label="Combo returns" value={money(totals.returned)} />
        <Metric label="Realized combo P&L" value={signed(totals.realized)} color={tone(totals.realized)} />
        <Metric label="Net funding P&L" value={signed(totals.withdrawn - totals.deposited)} color={tone(totals.withdrawn - totals.deposited)} />
      </dl>
      <nav className="tabs" aria-label="Dashboard view">
        <button type="button" aria-pressed={tab === "open"} onClick={() => setTab("open")}><Layers3 size={17} /> Open <span>{alive.length}</span></button>
        <button type="button" aria-pressed={tab === "history"} onClick={() => setTab("history")}><Clock3 size={17} /> History <span>{history.length}</span></button>
        <button type="button" aria-pressed={tab === "ledger"} onClick={() => setTab("ledger")}><WalletCards size={17} /> Funding</button>
      </nav>
      {tab === "open" && <section>
        <div className="section-heading list-heading"><h2>Open combos</h2>
          {refs.size > 0 && <button type="button" className="text-button sync" onClick={() => setRefresh((v) => v + 1)} title={sync ? "Last checked " + stamp.format(new Date(sync.at)) : undefined}><RefreshCw size={15} /> {sync?.unavailable ? "Retry quotes" : "Refresh prices"}</button>}
        </div>
        {sync && sync.unavailable > 0 && refs.size > 0 && <p className="error" role="status">Some prices are unavailable. Previously loaded values may be stale.</p>}
        {alive.length ? <div className="list">{alive.map(renderCombo)}</div> :
          <Empty icon={<Layers3 size={30} />} title="No open combos" detail="Paste a Polymarket share link or enter your picks manually to start tracking." action={() => setEditing(true)} />}
      </section>}
      {tab === "history" && <section>
        <div className="section-heading list-heading"><h2>Combo history</h2></div>
        {history.length ? <div className="list">{history.map(renderCombo)}</div> :
          <Empty icon={<ChartNoAxesColumnIncreasing size={30} />} title="No finished combos yet" detail="Won, dead, and fully cashed-out combos appear here." />}
      </section>}
      {tab === "ledger" && <section className="panel combo-card">
        <div className="section-heading card-heading"><h2>Funding ledger</h2><button type="button" className="button secondary" onClick={() => setAddingTransfer(!addingTransfer)} aria-expanded={addingTransfer}>{addingTransfer ? "Cancel" : "Log transfer"}</button></div>
        <dl className="metrics card-metrics funding-metrics"><Metric label="Deposited" value={money(totals.deposited)} /><Metric label="Withdrawn" value={money(totals.withdrawn)} /><Metric label="Net funding P&L" value={signed(totals.withdrawn - totals.deposited)} color={tone(totals.withdrawn - totals.deposited)} /></dl>
        <p className="muted funding-note">Withdrawals minus deposits. Combo returns are tracked separately, so a payout isn’t counted twice when you withdraw it.</p>
        {addingTransfer && <TransferForm save={(entry) => { updateLedger((current) => ({ ...current, transfers: [...current.transfers, entry] })); setAddingTransfer(false); }} />}
        {ledger.transfers.length ? <ul className="entries">{[...ledger.transfers].sort((a, b) => b.at.localeCompare(a.at)).map((entry) =>
          <li key={entry.id}><span className="transfer-entry">{entry.kind === "deposit" ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}<span><strong>{entry.kind === "deposit" ? "Deposit" : "Withdrawal"}</strong><small>{entry.method} · {date.format(new Date(entry.at))}</small></span></span><strong>{money(entry.amount)}</strong></li>
        )}</ul> : <p className="muted funding-note">No transfers recorded yet.</p>}
      </section>}
      <footer className="site-footer"><span>Saved on this device · No account required</span><span>Cash-out estimates multiply leg probabilities. They are not offers.</span></footer>
    </main>
  </>;
}

const noSubscribe = () => () => {};
export function Dashboard() {
  const ready = useSyncExternalStore(noSubscribe, () => true, () => false);
  return ready ? <DashboardContent /> : <main className="shell"><p className="loading">Loading ComboTrack…</p></main>;
}
