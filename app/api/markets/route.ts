import { marketSlug } from "@/lib/links";
import { getMarket, lookupMarkets, object } from "@/lib/market-data";
import type { MarketRef } from "@/lib/tracker";

export async function POST(request: Request) {
  try {
    const data = object(await request.json());
    if (typeof data.link === "string" && data.link.length <= 2_000) {
      const markets = await lookupMarkets(data.link);
      if (!markets.length) return Response.json({ error: "No public market found for this link." }, { status: 404 });
      return Response.json({ markets });
    }
    if (!Array.isArray(data.refs) || data.refs.length < 1 || data.refs.length > 20) {
      return Response.json({ error: "Provide 1–20 market references." }, { status: 400 });
    }
    const refs: MarketRef[] = data.refs.map((raw) => {
      const { venue, slug, eventSlug } = object(raw);
      if ((venue !== "global" && venue !== "us") || !marketSlug(slug)
        || (eventSlug !== undefined && !marketSlug(eventSlug))) throw new Error("Invalid market reference.");
      return { venue, slug, eventSlug };
    });
    const rows = await Promise.allSettled(refs.map((ref) => getMarket(ref)));
    const markets = rows.flatMap((row) => row.status === "fulfilled" && row.value ? [row.value] : []);
    return Response.json({ markets, unavailable: refs.length - markets.length });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not fetch public markets." }, { status: 422 });
  }
}
