import { prisma } from "@/lib/db";
import { getOfflineRound } from "@/lib/offline-round";
import { currentActor } from "@/lib/session";

// The open round's list for the pickup screen to keep on the phone (HK-23).
export async function GET(_req: Request, ctx: RouteContext<"/api/rounds/[id]/offline">) {
  const headers = { "Cache-Control": "no-store" };
  const actor = await currentActor();
  if (!actor) return Response.json({ status: 401, error: "unauthorised" }, { status: 401, headers });
  const { id } = await ctx.params;
  const result = await getOfflineRound(prisma, actor, id);
  return Response.json(result, { status: result.status, headers });
}
