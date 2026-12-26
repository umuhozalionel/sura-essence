/**
 * GET   /api/admin/car-days → { item: { extra, taken, ours } }, from today on.
 * PATCH /api/admin/car-days  { date, vehicleId, state } → "ours" (one of our own is free that day), "taken" (none is) or "unmarked"
 *                            { extra }                  → RWF added to a Movana ride when none is.
 * Needs fleet:view to read and fleet:edit to save. A save is live at once, like a price.
 */
import { parseCarDaysEdit, readCarDays, saveCarDays } from "@/lib/cms/car-days-server";
import { actorOf, getAdminSession } from "@/lib/admin-auth";
import { adminBody, adminGuard, adminJson, fail, invalid, serverError } from "@/lib/cms/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const blocked = await adminGuard(req, { write: false, perm: "fleet:view" });
  if (blocked) return blocked;
  try {
    return adminJson({ item: await readCarDays() });
  } catch (err) {
    return serverError("get car days", err);
  }
}

export async function PATCH(req: Request) {
  const blocked = await adminGuard(req, { write: true, perm: "fleet:edit" });
  if (blocked) return blocked;
  const body = await adminBody(req, 1024);
  if (!body.ok) return fail(body.error, body.status);
  const parsed = parseCarDaysEdit(body.value);
  if (!parsed.ok) return invalid(parsed);
  const session = await getAdminSession();
  if (!session) return fail("unauthorized", 401);
  try {
    return adminJson({ item: await saveCarDays(parsed.value, actorOf(session)) });
  } catch (err) {
    return serverError("save car days", err);
  }
}
