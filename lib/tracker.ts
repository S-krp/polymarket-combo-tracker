export type Venue = "global" | "us";
export type LegStatus = "pending" | "live" | "won" | "lost";
export type ComboStatus = "alive" | "dead" | "settled";
export type MarketRef = { venue: Venue; slug: string; eventSlug?: string };
export type Quote = {
  probability: number | null;
  status: LegStatus;
  score?: string;
  phase?: string;
  settlesAt?: string;
  closedAt?: string;
  checkedAt: string;
};
export type Market = MarketRef & { name: string; outcomes: { pick: string; quote: Quote }[] };
export type Leg = {
  id: string;
  name: string;
  pick: string;
  buyPrice: number | null;
  market?: MarketRef;
  quote?: Quote;
};
export type CashOut = { id: string; amount: number; share: number; at: string };
export type Combo = {
  id: string;
  title: string;
  at: string;
  cost: number;
  payout: number;
  multiplier: number;
  legs: Leg[];
  sales: CashOut[];
  source?: string;
};
export type Transfer = { id: string; kind: "deposit" | "withdrawal"; amount: number; at: string; method: string };
export type Ledger = { combos: Combo[]; transfers: Transfer[] };
export type ImportPreview = { legs: Omit<Leg, "id">[]; multiplier?: number; cost?: number; payout?: number };
export const emptyLedger: Ledger = { combos: [], transfers: [] };

export function legStatus(leg: Leg): LegStatus {
  return leg.quote?.status ?? "pending";
}

export function recordCashOut(combo: Combo, sale: CashOut): Combo {
  const { remaining, status } = summarize(combo);
  if (remaining <= 0) return combo;
  if (status !== "alive") {
    const closureTimes = combo.legs
      .filter((leg) => legStatus(leg) === (status === "dead" ? "lost" : "won"))
      .map(({ quote }) => Date.parse(quote?.closedAt ?? quote?.checkedAt ?? ""))
      .filter(Number.isFinite);
    const closedAt = status === "dead" ? Math.min(...closureTimes) : Math.max(...closureTimes);
    if (Number.isFinite(closedAt) && Date.parse(sale.at) > closedAt) return combo;
  }
  return { ...combo, sales: [...combo.sales, sale] };
}

export function summarize(combo: Combo) {
  const remaining = combo.sales.reduce((share, sale) => share * (1 - sale.share), 1);
  const proceeds = combo.sales.reduce((total, sale) => total + sale.amount, 0);
  const won = combo.legs.filter((leg) => legStatus(leg) === "won").length;
  const killedBy = combo.legs.find((leg) => legStatus(leg) === "lost");
  const allWon = combo.legs.length > 0 && won === combo.legs.length;
  const status: ComboStatus = killedBy ? "dead" : allWon || remaining === 0 ? "settled" : "alive";
  const payout = allWon ? remaining * combo.payout : 0;
  const quotes = combo.legs.map((leg) => legStatus(leg) === "won" ? 1 : leg.quote?.probability ?? null);
  const cashOut = status !== "alive" ? payout : quotes.some((quote) => quote === null)
    ? null : remaining * combo.payout * quotes.reduce<number>((total, quote) => total * (quote ?? 0), 1);
  const next = Math.min(Infinity, ...combo.legs.filter((leg) => {
    const status = legStatus(leg);
    return status === "live" || status === "pending";
  }).flatMap((leg) => {
    const time = Date.parse(leg.quote?.settlesAt ?? "");
    return Number.isFinite(time) ? [time] : [];
  }));
  return {
    status, remaining, proceeds, won, killedBy, payout, cashOut, next,
    openBasis: status === "alive" ? remaining * combo.cost : 0,
    salePnL: proceeds - (1 - remaining) * combo.cost,
    totalReturned: proceeds + payout,
    profit: status === "alive" ? null : proceeds + payout - combo.cost,
  };
}

export function ledgerTotals({ combos, transfers }: Ledger) {
  return {
    staked: combos.reduce((sum, combo) => sum + combo.cost, 0),
    returned: combos.reduce((sum, combo) => sum + summarize(combo).totalReturned, 0),
    realized: combos.reduce((sum, combo) => {
      const result = summarize(combo);
      return sum + (result.profit ?? result.salePnL);
    }, 0),
    deposited: transfers.filter(({ kind }) => kind === "deposit").reduce((sum, entry) => sum + entry.amount, 0),
    withdrawn: transfers.filter(({ kind }) => kind === "withdrawal").reduce((sum, entry) => sum + entry.amount, 0),
  };
}

export function refreshInterval(combos: Combo[]) {
  return combos.some((combo) => combo.legs.some((leg) => leg.market && legStatus(leg) === "live")) ? 45_000 : 300_000;
}
