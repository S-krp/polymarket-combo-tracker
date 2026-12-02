import assert from "node:assert/strict";
import test from "node:test";
import { decodeGlobalShare, importCombo, readUsSharePage } from "../lib/combo-data";
import { marketRefs, polymarketLink } from "../lib/links";
import { getMarket, lookupMarkets, normalizeMarket } from "../lib/market-data";
import { payoutForCost } from "../lib/payout";
import { ledgerTotals, recordCashOut, refreshInterval, summarize, type Combo, type LegStatus, type Quote } from "../lib/tracker";

const at = "2025-11-02T18:00:00.000Z";
const quote = (status: LegStatus, probability: number | null): Quote => ({ status, probability, checkedAt: at, settlesAt: at });
const combo: Combo = {
  id: "combo", title: "Sunday", cost: 10, payout: 50, multiplier: 5, at,
  legs: [
    { id: "1", name: "Game 1", pick: "Home", buyPrice: .5, market: { venue: "global", slug: "game-1" }, quote: quote("live", .6) },
    { id: "2", name: "Game 2", pick: "Away", buyPrice: .4, quote: quote("pending", .5) },
  ],
  sales: [],
};

test("changing imported stake scales the default but keeps a manually entered payout", () => {
  assert.equal(payoutForCost({ value: "" }, "1.68", 50.251256281).value, "84.42");
  assert.equal(payoutForCost({ value: "" }, "1.68").value, "");
  assert.equal(payoutForCost({ value: "50.00" }, "12", 5).value, "60.00");
  assert.equal(payoutForCost({ value: "72.00", manual: true }, "12", 5).value, "72.00");
});

test("a pre-settlement cash-out can reduce the already settled payout", () => {
  const won = { ...combo, legs: combo.legs.map((leg) => ({ ...leg, quote: quote("won", 1) })) };
  const sale = { id: "late-entry", share: .5, amount: 8, at: "2025-11-02T17:00:00.000Z" };
  assert.equal(summarize(won).payout, 50);
  const updated = recordCashOut(won, sale);
  assert.equal(summarize(updated).payout, 25);
  assert.equal(summarize(updated).profit, 23);
  const closed = recordCashOut(updated, { ...sale, share: 1 });
  assert.equal(recordCashOut(closed, sale), closed);
});

test("settled winners reject cash-outs after the last leg closed, not after the scheduled end", () => {
  const legs = ["22:57:57", "23:10:55"].map((closedTime, i) => {
    const market = normalizeMarket({ venue: "global", slug: "leg-" + i }, {
      question: "Test leg", outcomes: ["Yes"], outcomePrices: [1], closed: true, automaticallyResolved: true,
      endDate: "2025-11-02T18:00:00Z", closedTime: `2025-11-02 ${closedTime}+00`,
    });
    assert.ok(market);
    return { ...combo.legs[i], quote: market.outcomes[0].quote };
  });
  const won = { ...combo, legs };
  const sale = { id: "historical", share: .5, amount: 8, at: "2025-11-02T23:05:00Z" };
  assert.equal(summarize(recordCashOut(won, sale)).payout, 25);
  assert.equal(recordCashOut(won, { ...sale, at: "2025-11-02T23:11:00Z" }), won);
  const manualQuote: Quote = { status: "won", probability: 1, checkedAt: at };
  const manual = { ...won, legs: combo.legs.map((leg) => ({ ...leg, quote: manualQuote })) };
  assert.equal(recordCashOut(manual, sale), manual);
});

test("card uses live prices, compounds partial exposure, and separates sale P&L", () => {
  assert.equal(refreshInterval([combo]), 45_000);
  assert.equal(refreshInterval([]), 300_000);
  assert.equal(summarize(combo).next, Date.parse(at));
  const sold = { ...combo, sales: [{ id: "1", share: .5, amount: 8, at }, { id: "2", share: .2, amount: 3, at }] };
  const result = summarize(sold);
  assert.equal(result.remaining, .4);
  assert.equal(result.cashOut, 6);
  assert.equal(result.salePnL, 5);
  assert.equal(result.openBasis, 4);
  assert.equal(summarize({ ...combo, legs: [{ ...combo.legs[0], quote: undefined }, combo.legs[1]] }).cashOut, null);
});

test("a loss closes the combo with the killing leg; a win pays only remaining exposure", () => {
  const sold = { ...combo, sales: [{ id: "1", share: .5, amount: 8, at }] };
  const dead = summarize({ ...sold, legs: [sold.legs[0], { ...sold.legs[1], quote: quote("lost", 0) }] });
  assert.equal(dead.status, "dead");
  assert.equal(dead.killedBy?.id, "2");
  assert.equal(dead.cashOut, 0);
  assert.equal(dead.profit, -2);
  const won = { ...sold, legs: sold.legs.map((leg) => ({ ...leg, quote: quote("won", 1) })) };
  assert.equal(summarize(won).cashOut, 25);
  assert.equal(summarize(won).profit, 23);
  assert.deepEqual(ledgerTotals({ combos: [won], transfers: [
    { id: "t1", kind: "deposit", amount: 40, at, method: "bank" },
    { id: "t2", kind: "withdrawal", amount: 33, at, method: "bank" },
  ] }), { staked: 10, returned: 33, realized: 23, deposited: 40, withdrawn: 33 });
});

test("Gamma only grades resolved outcomes and exposes sports score and phase", () => {
  const ref = { venue: "global" as const, slug: "nfl-lac-ten-2025-11-02" };
  const raw = { question: "Chargers vs. Titans", outcomes: '["Chargers", "Titans"]', outcomePrices: '["1", "0"]', endDate: at };
  const live = normalizeMarket(ref, raw, { score: "14-10", period: "Q3", elapsed: "08:12", live: true });
  assert.equal(live?.outcomes[1].quote.status, "live");
  assert.equal(live?.outcomes[1].quote.phase, "Q3 · 08:12");
  const final = normalizeMarket(ref, { ...raw, closed: true, umaResolutionStatus: "resolved" }, { score: "27-20", ended: true });
  assert.deepEqual(final?.outcomes.map((entry) => entry.quote.status), ["won", "lost"]);
  assert.equal(final?.outcomes[0].quote.score, "27-20");
  assert.equal(normalizeMarket(ref, { ...raw, closed: true })?.outcomes[0].quote.status, "pending");
  assert.equal(normalizeMarket(ref, { ...raw, closed: true, outcomePrices: '["0.5","0.5"]', umaResolutionStatus: "resolved" })?.outcomes[0].quote.status, "pending");
});

test("US authoritative settlement maps to long and short even when quotes disagree", () => {
  const ref = { venue: "us" as const, slug: "aec-nfl-lac-ten-2025-11-02" };
  const raw = { question: "Los Angeles vs. Tennessee", status: "MARKET_STATUS_RESOLVED",
    marketSides: [{ description: "Chargers", long: true, price: ".7" }, { description: "Titans", long: false, price: ".3" }] };
  assert.deepEqual(normalizeMarket(ref, raw, {}, 1)?.outcomes.map((entry) => entry.quote.status), ["won", "lost"]);
});

test("US instruments without event references resolve modern and legacy sports event slugs", async (t) => {
  const modern = "nba-bos-dal-2026-11-30";
  const legacy = "aec-nfl-lac-ten-2025-11-02";
  const requested: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL) => {
    const pathname = new URL(input).pathname;
    requested.push(pathname);
    const slug = pathname.split("/").at(-1);
    if (pathname.includes("/market/slug/")) {
      return Response.json({ market: { slug, question: "Test game", outcomes: ["Home", "Away"], outcomePrices: [0.4, 0.6] } });
    }
    if (slug === modern || slug === legacy) return Response.json({ event: { slug, score: "12-8", live: true } });
    return new Response(null, { status: 404 });
  });
  for (const [slug, eventSlug] of [[`aec-${modern}`, modern], [legacy, legacy]]) {
    const result = await getMarket({ venue: "us", slug });
    assert.equal(result?.eventSlug, eventSlug);
    assert.equal(result?.outcomes[0].quote.score, "12-8");
    assert.equal(result?.outcomes[0].quote.status, "live");
  }
  assert.deepEqual(requested.filter((path) => path.includes("/events/")), [
    `/v1/events/slug/${modern}`, "/v1/events/slug/nfl-lac-ten-2025-11-02", `/v1/events/slug/${legacy}`,
  ]);
});

test("share payload identifies original leg market IDs and outcome indexes", () => {
  const raw = { st: "h", proxyWallet: "fixture", betAmount: "5", toWin: "12.5", legs: [{ m: "650210", sd: "y" }, { m: "650226", sd: "n" }] };
  const encoded = Buffer.from(JSON.stringify(raw)).toString("base64url");
  assert.deepEqual(decodeGlobalShare(encoded), { cost: 5, payout: 12.5, multiplier: 2.5, legs: [{ id: "650210", index: 0 }, { id: "650226", index: 1 }] });
  assert.throws(() => decodeGlobalShare(Buffer.from(JSON.stringify({ legs: [{ m: "not-an-id" }] })).toString("base64url")));
});

test("international Copy Link and rebuild URLs import the same combo, not single-position shares", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (input: string | URL) => {
    const url = new URL(input);
    const market = (id: string) => ({ id, slug: "market-" + id, question: "Market " + id, outcomes: ["Yes", "No"], outcomePrices: [0.4, 0.6] });
    if (url.hostname === "api.defi.polymarket.com") {
      assert.deepEqual(url.searchParams.getAll("id"), ["101", "102"]);
      return Response.json({ markets: ["101", "102"].map(market) });
    }
    assert.equal(url.hostname, "gamma-api.polymarket.com");
    return Response.json(market(url.pathname.split("-").at(-1)!));
  });
  const payload = Buffer.from(JSON.stringify({ proxyWallet: "fixture", st: "h", pickCount: 2, betAmount: "5", toWin: "20", legs: [{ m: "101", sd: "y" }, { m: "102", sd: "n" }] })).toString("base64url");
  const copied = await importCombo("https://polymarket.com/share/" + payload);
  const rebuilt = await importCombo("https://polymarket.com/?sharedCombo=" + payload);
  for (const preview of [copied, rebuilt]) {
    assert.deepEqual(preview.legs.map(({ pick, market }) => [pick, market?.slug]), [["Yes", "market-101"], ["No", "market-102"]]);
    assert.equal(preview.multiplier, 4);
  }
  const single = Buffer.from(JSON.stringify({ proxyWallet: "fixture", marketSlug: "market-101", outcome: "Yes", betAmount: "5", toWin: "10" })).toString("base64url");
  const count = fetch.mock.callCount();
  await assert.rejects(importCombo("https://polymarket.com/share/" + single), /Expected 2–20 legs/);
  assert.equal(fetch.mock.callCount(), count);
});

test("US share page reads the instrument from Next.js Flight props", () => {
  const chunk = '8:{"comboSlug":"caoc-fixture","multiplier":"2.5"}\n';
  assert.deepEqual(readUsSharePage("<script>self.__next_f.push(" + JSON.stringify([1, chunk]) + ")</script>"), { slug: "caoc-fixture", multiplier: 2.5 });
  assert.equal(readUsSharePage("<script>{\"comboSlug\":\"caoc-unrelated\"}</script>"), undefined);
});

test("US app share links import up to 30 legs and ignore referral parameters", async (t) => {
  const token = "0Zz8AabBcCdDeEfFgG12";
  const instrument = "crossd-fixture";
  const shareUrl = "https://polymarket.us/combos/" + token;
  const multiplier = 50.25;
  const chunk = '8:' + JSON.stringify({ comboSlug: instrument, multiplier: String(multiplier) }) + '\n';
  const legs = Array.from({ length: 30 }, (_, index) => ({
    slug: "market-" + index, outcome: "Yes", title: "Test market " + index,
  }));
  let count = legs.length;
  const details = "https://gateway.polymarket.us/v1/combos/" + instrument + "/details";
  const fetch = t.mock.method(globalThis, "fetch", async (input: string | URL) => {
    const url = String(input);
    if (url === shareUrl) return new Response("<script>self.__next_f.push(" + JSON.stringify([1, chunk]) + ")</script>");
    if (url === details) return Response.json({ legs: [...legs, legs[0]].slice(0, count) });
    return new Response(null, { status: 404 });
  });
  const result = await importCombo(shareUrl + "?referrer=fixture");
  assert.deepEqual(result.legs.map(({ market }) => market?.slug), legs.map(({ slug }) => slug));
  assert.equal(result.multiplier, multiplier);
  assert.equal(result.cost, undefined);
  assert.equal(result.payout, undefined);
  assert.deepEqual(fetch.mock.calls.slice(0, 2).map(({ arguments: [url] }) => url), [shareUrl, details]);
  count = 31;
  await assert.rejects(importCombo(shareUrl), /Expected 2–30 legs/);
});

test("links are restricted to HTTPS Polymarket hosts", () => {
  assert.deepEqual(marketRefs("https://www.polymarket.us/sports/nfl/aec-nfl-lac-ten-2025-11-02")[0], { venue: "us", slug: "aec-nfl-lac-ten-2025-11-02" });
  for (const link of ["https://polymarket.com.evil.test", "http://polymarket.us", "https://polymarket.com@evil.test", "https://polymarket.com:1234"]) {
    assert.throws(() => polymarketLink(link));
  }
});

test("manual lookup only considers the three most specific slugs", () => {
  const extraSegments = Array.from({ length: 100 }, (_, i) => "missing-" + i).join("/");
  const refs = marketRefs("https://polymarket.com/sports/" + extraSegments + "/football/nfl/game");
  assert.deepEqual(refs.map(({ slug }) => slug), ["game", "nfl", "football"]);
});

test("an international event link includes spreads and totals even when its main market shares the slug", async (t) => {
  const event = "nfl-lac-ten-2025-11-02";
  const markets = [event, event + "-spread-away-8pt5", event + "-total-43pt5"].map((slug) => ({
    slug, question: slug, outcomes: ["Yes", "No"], outcomePrices: [0.4, 0.6],
  }));
  t.mock.method(globalThis, "fetch", async (input: string | URL) => {
    const pathname = new URL(input).pathname;
    if (pathname === "/events/slug/" + event) return Response.json({ slug: event, markets });
    if (pathname === "/markets/slug/" + event) return Response.json(markets[0]);
    return new Response(null, { status: 404 });
  });
  assert.deepEqual((await lookupMarkets("https://polymarket.com/event/" + event)).map(({ slug }) => slug), markets.map(({ slug }) => slug));
  assert.deepEqual((await lookupMarkets("https://polymarket.com/market/" + event)).map(({ slug }) => slug), [event]);
});
