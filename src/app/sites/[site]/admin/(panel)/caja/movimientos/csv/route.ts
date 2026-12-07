import { NextResponse, type NextRequest } from "next/server";
import { can, currentStaff } from "@/lib/auth";
import { formatDateTimeLong } from "@/lib/booking-format";
import { cashPeriod, listMovements } from "@/lib/cash-data";
import { GROUP_LABEL, GROUPS, METHOD_LABEL, movementTitle } from "@/lib/cash-labels";
import { csvLine, minorToDecimal } from "@/lib/payment-labels";

/** CSV de los movimientos del período (cash.read + reports.read), con los mismos filtros. */
export async function GET(request: NextRequest) {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "cash.read") || !can(ctx, "reports.read")) return new NextResponse("No encontrado", { status: 404 });
  const q = Object.fromEntries(request.nextUrl.searchParams);
  const tz = ctx.studio.timezone;
  const period = cashPeriod(q, tz);
  const group = q.g && (GROUPS as readonly string[]).includes(q.g) ? q.g : null;
  const rows = await listMovements(ctx, {
    from: period.desde, to: period.hasta, groups: group ? [group] : null, methods: q.m ? [q.m] : null,
    search: q.q?.slice(0, 60) || null, limit: 5000,
  });
  const lines = [
    csvLine(["Fecha", "Día", "Tipo", "Grupo", "Medio", "Monto", "Comisión", "Moneda", "Clienta", "Turno o pedido", "Servicio",
      "Profesional", "Categoría", "Descripción", "Motivo", "Anulado", "Caja del día", "Corrige la caja del", "Registró", "Suma a la caja"]),
    ...rows.slice().reverse().map((m) => csvLine([
      formatDateTimeLong(m.occurred_at, tz), m.local_date, movementTitle(m), GROUP_LABEL[m.grp] ?? m.grp, METHOD_LABEL[m.method] ?? m.method,
      minorToDecimal(Number(m.amount_minor)), m.fee_minor == null ? "" : minorToDecimal(Number(m.fee_minor)), m.currency,
      m.client_name, m.appointment_code ?? (m.order_code ? `Pedido ${m.order_code}` : ""), m.service_name, m.professional_name,
      m.category_name, m.description, m.reason, m.reversed ? "sí" : "", m.session_date ?? (m.before_cash ? "anterior a la caja" : "online"),
      m.corrects_session_date, m.created_by_name, m.method === "client_credit" ? "no" : "sí",
    ])),
  ];
  return new NextResponse("﻿" + lines.join("\r\n") + "\r\n", {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="caja-movimientos-${period.desde}-a-${period.hasta}.csv"`,
      "cache-control": "no-store",
    },
  });
}
