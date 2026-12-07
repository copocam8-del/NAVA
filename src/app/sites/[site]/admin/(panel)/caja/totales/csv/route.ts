import { NextResponse, type NextRequest } from "next/server";
import { can, currentStaff } from "@/lib/auth";
import { addDays } from "@/lib/booking-format";
import { cashPeriod, cashSummary } from "@/lib/cash-data";
import { csvLine, minorToDecimal } from "@/lib/payment-labels";

/** CSV de totales por día del período (cash.read + reports.read). Los días sin movimientos van en cero. */
export async function GET(request: NextRequest) {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "cash.read") || !can(ctx, "reports.read")) return new NextResponse("No encontrado", { status: 404 });
  const period = cashPeriod(Object.fromEntries(request.nextUrl.searchParams), ctx.studio.timezone, "30");
  const s = await cashSummary(ctx, period.desde, period.hasta);
  const byDay = new Map(s.by_day.map((d) => [d.date, d]));
  const lines = [csvLine(["Día", "Entró", "Salió", "Neto", "Moneda"])];
  for (let d = period.desde; d <= period.hasta; d = addDays(d, 1)) {
    const x = byDay.get(d);
    lines.push(csvLine([d, minorToDecimal(Number(x?.in_minor ?? 0)), minorToDecimal(Number(x?.out_minor ?? 0)), minorToDecimal(Number(x?.net_minor ?? 0)), s.currency]));
  }
  lines.push(csvLine(["Total", minorToDecimal(Number(s.in_minor)), minorToDecimal(Number(s.out_minor)), minorToDecimal(Number(s.net_minor)), s.currency]));
  return new NextResponse("﻿" + lines.join("\r\n") + "\r\n", {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="caja-totales-${period.desde}-a-${period.hasta}.csv"`,
      "cache-control": "no-store",
    },
  });
}
