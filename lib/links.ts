import type { MarketRef, Venue } from "./tracker";

const domains: Record<string, Venue> = {
  "polymarket.com": "global",
  "www.polymarket.com": "global",
  "polymarket.us": "us",
  "www.polymarket.us": "us",
};

export function marketSlug(value: unknown): value is string {
  return typeof value === "string" && /^[a-z\d][a-z\d_-]{0,199}$/i.test(value);
}

export function polymarketLink(value: string) {
  const input = new URL(value.trim());
  const venue = Object.hasOwn(domains, input.hostname) ? domains[input.hostname] : undefined;
  if (!venue || input.protocol !== "https:" || input.port || input.username || input.password) {
    throw new Error("Use an HTTPS link from polymarket.com or polymarket.us.");
  }
  const path = input.pathname.split("/").filter(Boolean);
  const url = new URL(input.pathname + input.search, venue === "us" ? "https://polymarket.us" : "https://polymarket.com");
  return { venue, path, url };
}

export function marketRefs(value: string): MarketRef[] {
  const { venue, path } = polymarketLink(value);
  if (!["event", "events", "market", "markets", "sports", "esports", "predictions", "live"].includes(path[0])
    || !marketSlug(path.at(-1)) || path.length < 2) {
    throw new Error("Paste an individual Polymarket market or event link.");
  }
  return [...new Set(path.slice(1).filter(marketSlug).slice(-3).reverse())].map((slug) => ({ venue, slug }));
}
