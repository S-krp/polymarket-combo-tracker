import { importCombo } from "@/lib/combo-data";

export async function POST(request: Request) {
  try {
    const data = await request.json();
    if (typeof data?.link !== "string" || data.link.length > 20_000) {
      return Response.json({ error: "Paste a Polymarket combo share link." }, { status: 400 });
    }
    return Response.json(await importCombo(data.link));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not read this combo link." }, { status: 422 });
  }
}
