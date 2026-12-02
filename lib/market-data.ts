import { marketSlug, marketRefs, polymarketLink } from "./links";
import type { Market, MarketRef, Quote } from "./tracker";

const gamma = "https://gamma-api.polymarket.com";
export const gateway = "https://gateway.polymarket.us";

export type Json = Record<string, unknown>;
export function object(value: unknown): Json {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Json : {};
}

export function array(value: unknown): unknown[] {
  if (typeof value === "string") {
    try { return array(JSON.parse(value)); } catch { return []; }
  }
  return Array.isArray(value) ? value : [];
}

export function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function probability(value: unknown): number | null {
  if (typeof value !== "number" && !text(value)) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
}

export async function publicData(url: string | URL, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(8000), cache: "no-store" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Public Polymarket data is temporarily unavailable.");
  return response.json();
}

function time(value: unknown): string | undefined {
  const date = text(value);
  if (!date) return;
  const ms = Date.parse(date);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

export function normalizeMarket(ref: MarketRef, raw: unknown, eventData?: unknown, settlement?: unknown): Market | null {
  const market = object(raw);
  const event = { ...object(array(market.events)[0]), ...object(eventData) };
  const name = text(market.question) ?? text(market.title);
  const sides = array(market.marketSides).map(object);
  const picks = array(market.outcomes);
  const prices = array(market.outcomePrices);
  const resolved = ref.venue === "us" ? market.status === "MARKET_STATUS_RESOLVED" :
    market.closed === true && (market.umaResolutionStatus === "resolved" || market.automaticallyResolved === true);
  const isLive = event.ended !== true && (event.live === true || Boolean(time(event.liveStartTime) && !time(event.liveEndTime)));
  const score = text(event.score);
  const phase = event.ended === true ? "Final" : isLive ? [text(event.period), text(event.elapsed)].filter(Boolean).join(" · ") || "Live" : undefined;
  const settlesAt = time(event.endDate) ?? time(market.endDate) ?? time(market.gameStartTime);
  const closedAt = resolved ? time(market.closedTime) : undefined;
  const settledLong = probability(settlement);
  if (!name || (!picks.length && !sides.length)) return null;
  const outcomes = (picks.length ? picks : sides.map((side) => side.description)).flatMap((value, i) => {
    const pick = text(value);
    if (!pick) return [];
    const side = sides.find((side) => text(side.description) === pick) ?? sides[i];
    const settle = settledLong !== null && typeof side?.long === "boolean" ? (side.long ? settledLong : 1 - settledLong) : null;
    const price = settle ?? probability(prices[i]) ?? probability(side?.price);
    const status = resolved && price === 1 ? "won" : resolved && price === 0 ? "lost" : isLive && !resolved ? "live" : "pending";
    const quote: Quote = { status, probability: price, score, phase, settlesAt, closedAt, checkedAt: new Date().toISOString() };
    return [{ pick, quote }];
  });
  return outcomes.length ? { ...ref, name, outcomes } : null;
}

export async function getMarket(ref: MarketRef): Promise<Market | null> {
  if (!marketSlug(ref.slug)) return null;
  const slug = encodeURIComponent(ref.slug);
  if (ref.venue === "global") {
    return normalizeMarket(ref, await publicData(gamma + "/markets/slug/" + slug));
  }
  const raw = object(await publicData(gateway + "/v1/market/slug/" + slug)).market;
  if (!raw) return null;
  const market = object(raw);
  const inferred = ref.slug.match(/^([a-z]+-.+?-\d{4}-\d{2}-\d{2})(?:-|$)/)?.[1];
  const unprefixed = inferred?.replace(/^[a-z]+-/, "");
  const knownEvent = ref.eventSlug ?? text(market.eventSlug);
  const candidates = knownEvent ? [knownEvent] : [unprefixed, inferred ?? ref.slug];
  const [eventData, settlement] = await Promise.all([
    (async () => {
      for (const candidate of new Set(candidates)) {
        if (!marketSlug(candidate)) continue;
        const result = await publicData(gateway + "/v1/events/slug/" + encodeURIComponent(candidate)).catch(() => null);
        const event = object(object(result).event);
        if (event.slug === candidate) return event;
      }
      return {};
    })(),
    market.status === "MARKET_STATUS_RESOLVED" ? publicData(gateway + "/v1/markets/" + slug + "/settlement").catch(() => null) : null,
  ]);
  const eventSlug = text(eventData.slug) ?? knownEvent;
  // The two sites publish the same game ID; use it as the guard for missing US scores.
  const globalSlug = eventSlug === inferred ? unprefixed : eventSlug;
  if (eventData.gameId && !text(eventData.score) && marketSlug(globalSlug)) {
    const globalEvent = object(await publicData(gamma + "/events/slug/" + encodeURIComponent(globalSlug)).catch(() => null));
    if (String(globalEvent.gameId) === String(eventData.gameId)) {
      for (const key of ["score", "live", "ended", "period", "elapsed"]) eventData[key] = globalEvent[key] ?? eventData[key];
    }
  }
  return normalizeMarket({ ...ref, eventSlug }, raw, eventData, object(settlement).settlement);
}

async function lookupEventMarkets(ref: MarketRef): Promise<Market[]> {
  const slug = encodeURIComponent(ref.slug);
  const data = await publicData(ref.venue === "us" ? gateway + "/v1/events/slug/" + slug : gamma + "/events/slug/" + slug);
  const event = object(ref.venue === "us" ? object(data).event : data);
  return array(event.markets).slice(0, 100).flatMap((raw) => {
    const slug = object(raw).slug;
    const market = marketSlug(slug) ? normalizeMarket({ ...ref, slug, eventSlug: text(event.slug) }, raw, event) : null;
    return market ? [market] : [];
  });
}

export async function lookupMarkets(value: string): Promise<Market[]> {
  const { venue, path } = polymarketLink(value);
  const eventFirst = venue === "global" && path[0] !== "market" && path[0] !== "markets";
  for (const ref of marketRefs(value)) {
    const found = eventFirst ? await lookupEventMarkets(ref) : [];
    if (found.length) return found;
    const market = await getMarket(ref);
    if (market) return [market];
    if (!eventFirst) {
      const fallback = await lookupEventMarkets(ref);
      if (fallback.length) return fallback;
    }
  }
  return [];
}
