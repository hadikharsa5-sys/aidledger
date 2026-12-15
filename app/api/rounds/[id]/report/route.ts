import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { reportFileName, reportWorkbook } from "@/lib/report-export";
import { getRoundReport } from "@/lib/round-report";

// MH-14: the round report as an Excel file. Managers, coordinators and admins
// of the round's organisation only (report.view, checked in getRoundReport).
export async function GET(_req: Request, ctx: RouteContext<"/api/rounds/[id]/report">) {
  const headers = { "Cache-Control": "no-store" };
  const session = await auth();
  if (!session?.user) return Response.json({ status: 401, error: "unauthorised" }, { status: 401, headers });
  const { id } = await ctx.params;
  const actor = { userId: session.user.id, role: session.user.role, organisationId: session.user.organisationId };

  const result = await getRoundReport(prisma, actor, id);
  if (result.status !== 200) return Response.json(result, { status: result.status, headers });

  const file = reportWorkbook(result.report);
  return new Response(new Uint8Array(file), {
    headers: {
      ...headers,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${reportFileName(result.report)}"`,
      "Content-Length": String(file.length),
    },
  });
}
