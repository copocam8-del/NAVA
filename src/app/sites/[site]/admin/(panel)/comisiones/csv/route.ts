import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { can, currentStaff } from "@/lib/auth";
import { cashPeriod } from "@/lib/cash-data";
import { commissionsCsv } from "@/lib/commission-report";
import { commissionReport } from "@/lib/commissions-data";

/** CSV de comisiones del período (la base decide qué ve cada una: reports.read o solo lo suyo). */
export async function GET(request: NextRequest) {
  const ctx = await currentStaff();
  if (!ctx) return new NextResponse("No encontrado", { status: 404 });
  const q = Object.fromEntries(request.nextUrl.searchParams);
  const period = cashPeriod({ p: "mes", ...q }, ctx.studio.timezone);
  const pro = can(ctx, "reports.read") && z.uuid().safeParse(q.pro).success ? q.pro : null;
  const report = await commissionReport(ctx, period.desde, period.hasta, pro);
  if (!report.available) return new NextResponse("No encontrado", { status: 404 });
  return new NextResponse(commissionsCsv(report.rows, ctx.studio.timezone, ctx.studio.currency), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="comisiones-${period.desde}-a-${period.hasta}.csv"`,
      "cache-control": "no-store",
    },
  });
}
