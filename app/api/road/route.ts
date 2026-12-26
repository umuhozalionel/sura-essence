/**
 * GET /api/road?points=lat,lon;lat,lon → the road through these places in Rwanda
 * (lib/road.ts Road). The booking form prices with it and draws it on the map;
 * the server measures the same road again when the booking is sent.
 * 404 when it can't be measured: the form then says the team will confirm the price.
 */
import type { NextRequest } from "next/server";
import { getActivePricing } from "@/lib/cms/pricing-config-server";
import { NO_STORE, fail } from "@/lib/cms/server";
import { parseRoadKey } from "@/lib/road";
import { getRoad } from "@/lib/road-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const text = req.nextUrl.searchParams.get("points") ?? "";
  const points = text.length <= 400 ? parseRoadKey(text) : null;
  if (!points) return fail("invalid", 400);
  const { config } = await getActivePricing();
  const road = await getRoad(points, config);
  return road ? Response.json(road, { headers: NO_STORE }) : fail("no_road", 404);
}
