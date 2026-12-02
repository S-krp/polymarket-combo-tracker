import { marketSlug, polymarketLink } from "./links";
import { array, gateway, getMarket, normalizeMarket, object, probability, publicData, text } from "./market-data";
import type { ImportPreview, Leg, Market, Quote } from "./tracker";

type ImportedLeg = Omit<Leg, "id">;
const usInstrument = /^(?:caoc|crossd)-[a-z\d_-]{1,1990}$/i;

function number(value: unknown) {
  if (typeof value !== "number" && !text(value)) return;
  const n = Number(value);
  if (Number.isFinite(n) && n > 0) return n;
}

export function decodeGlobalShare(value: string) {
  if (!/^[a-z\d_-]{1,16000}$/i.test(value)) throw new Error("This international combo share payload is invalid.");
  const data = object(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
  const payload = array(data.legs);
  if (payload.length < 2 || payload.length > 20) throw new Error("Expected 2–20 legs in the share link.");
  const legs = payload.map((raw) => {
    const row = object(raw);
    const id = String(row.m ?? "");
    if (!/^\d{1,20}$/.test(id) || (row.sd !== undefined && row.sd !== "n" && row.sd !== "y")) {
      throw new Error("Could not read a market selection in this combo.");
    }
    return { id, index: row.sd === "n" ? 1 : 0 };
  });
  const cost = number(data.betAmount);
  const payout = number(data.toWin);
  return { legs, cost, payout, multiplier: cost && payout ? payout / cost : undefined };
}

async function importGlobal(value: string): Promise<ImportPreview> {
  const share = decodeGlobalShare(value);
  const ids = [...new Set(share.legs.map(({ id }) => id))];
  const query = new URLSearchParams({ limit: String(ids.length) });
  ids.forEach((id) => query.append("id", id));
  const data = await publicData("https://api.defi.polymarket.com/v1/markets?" + query).catch(() => null);
  const byId = new Map(array(object(data).markets).map((market) => [String(object(market).id), market]));
  const legs = await Promise.all(share.legs.map(async ({ id, index }) => {
    const raw = byId.get(id) ?? await publicData("https://gamma-api.polymarket.com/markets/" + id);
    const slug = object(raw).slug;
    if (!marketSlug(slug)) throw new Error("A leg is no longer available from Polymarket.");
    const market = await getMarket({ venue: "global", slug }).catch(() => null)
      ?? normalizeMarket({ venue: "global", slug }, raw);
    const outcome = market?.outcomes[index];
    if (!market || !outcome) throw new Error("Polymarket did not return an outcome for a combo leg.");
    return { name: market.name, pick: outcome.pick, market: { venue: market.venue, slug }, quote: outcome.quote, buyPrice: null };
  }));
  return { cost: share.cost, payout: share.payout, multiplier: share.multiplier, legs };
}

export function readUsSharePage(html: string) {
  let flight = "";
  for (const script of html.matchAll(/self\.__next_f\.push\((\[1,.*?\])\)<\/script>/gs)) {
    try {
      const [, chunk] = JSON.parse(script[1]);
      if (typeof chunk === "string") flight += chunk;
    } catch { continue; }
  }
  const combo = flight.match(/"comboSlug"\s*:\s*"((?:caoc|crossd)-[a-z\d_-]{1,1990})"/i);
  if (!combo) return;
  return { slug: combo[1], multiplier: number(flight.match(/"multiplier"\s*:\s*"?([\d.]+)/)?.[1]) };
}

function matchUsOutcome(market: Market | null, outcome: string | undefined, side: unknown) {
  const matching = market?.outcomes.find((entry) => entry.pick === outcome);
  const index = side === "OUTCOME_SIDE_YES" || side === 1 ? 0 : side === "OUTCOME_SIDE_NO" || side === 2 ? 1 : -1;
  return matching ?? market?.outcomes[index];
}

async function importUs(path: string[]): Promise<ImportPreview> {
  if (path.length !== 2 || path[0] !== "combos") throw new Error("Use a Polymarket US /combos/… share link.");
  const token = path[1];
  let share: { slug: string; multiplier?: number } | undefined;
  if (usInstrument.test(token)) share = { slug: token };
  else if (/^[a-z\d]{20}$/i.test(token)) {
    const response = await fetch("https://polymarket.us/combos/" + token, {
      signal: AbortSignal.timeout(8000), redirect: "error", cache: "no-store",
    });
    if (response.ok) share = readUsSharePage(await response.text());
  }
  if (!share) throw new Error("This US share did not expose a publicly readable combo. Check the link or add it manually.");
  const raw = object(await publicData(gateway + "/v1/combos/" + encodeURIComponent(share.slug) + "/details"));
  const selections = array(raw.legs);
  if (selections.length < 2 || selections.length > 20) throw new Error("No complete public combo was found for this link.");
  const legs: ImportedLeg[] = await Promise.all(selections.map(async (raw) => {
    const row = object(raw);
    const slug = row.slug;
    const eventSlug = marketSlug(row.eventSlug) ? row.eventSlug : undefined;
    if (!marketSlug(slug)) throw new Error("A leg did not include a valid market slug.");
    const ref = { venue: "us" as const, slug, eventSlug };
    const market = await getMarket(ref).catch(() => null);
    const outcome = text(row.outcome);
    const match = matchUsOutcome(market, outcome, row.outcomeSide);
    const status: Quote["status"] = row.state === "COMBO_LEG_STATE_WON" ? "won" :
      row.state === "COMBO_LEG_STATE_LOST" ? "lost" : row.live === true ? "live" : "pending";
    const quote: Quote = match?.quote ?? {
      probability: status === "won" ? 1 : status === "lost" ? 0 :
        probability(object(row.indicativePrice).value ?? row.indicativePrice),
      status, checkedAt: new Date().toISOString(),
    };
    if (status === "won" || status === "lost") {
      quote.status = status;
      quote.probability = status === "won" ? 1 : 0;
    }
    const pick = match?.pick ?? outcome;
    if (!pick) throw new Error("Polymarket did not return an outcome for a combo leg.");
    return { name: market?.name ?? text(row.title) ?? slug, pick, market: ref, quote, buyPrice: null };
  }));
  return { legs, multiplier: share.multiplier };
}

export async function importCombo(value: string): Promise<ImportPreview> {
  const { venue, path, url } = polymarketLink(value);
  if (venue === "us") return importUs(path);
  const shared = url.searchParams.get("sharedCombo");
  if (!shared) throw new Error("This international link does not contain the sharedCombo payload. Copy the combo share link, not the market page URL.");
  return importGlobal(shared);
}
