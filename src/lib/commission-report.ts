/**
 * Comisiones por profesional: armado del resumen y del CSV. Todo número sale de la base
 * (commission_report); acá solo se agrupa y se da formato. Funciones puras (Vitest).
 */
import { formatDayShort, ymdIn } from "./booking-format";
import { csvLine, minorToDecimal } from "./payment-labels";

/** Una fila de commission_report (un turno atendido). */
export type CommissionRow = {
  appointment_id: string;
  code: string;
  starts_at: string;
  professional_id: string;
  professional_name: string;
  service_name: string;
  price_minor: number;
  extras_minor: number;
  discounts_minor: number;
  base_minor: number;
  commission_percent: number;
  commission_minor: number;
  currency: string;
};

export type CommissionByProfessional = {
  professional_id: string;
  professional_name: string;
  appointments: number;
  base_minor: number;
  commission_minor: number;
};

/** Total por profesional (ordenado por nombre) y total general. */
export function summarizeCommissions(rows: CommissionRow[]) {
  const by = new Map<string, CommissionByProfessional>();
  for (const r of rows) {
    const x = by.get(r.professional_id) ?? {
      professional_id: r.professional_id, professional_name: r.professional_name, appointments: 0, base_minor: 0, commission_minor: 0,
    };
    x.appointments += 1;
    x.base_minor += Number(r.base_minor);
    x.commission_minor += Number(r.commission_minor);
    by.set(r.professional_id, x);
  }
  const professionals = [...by.values()].sort((a, b) => a.professional_name.localeCompare(b.professional_name, "es"));
  return {
    professionals,
    appointments: rows.length,
    base_minor: professionals.reduce((s, p) => s + p.base_minor, 0),
    commission_minor: professionals.reduce((s, p) => s + p.commission_minor, 0),
  };
}

/** "40" / "25,5" (coma decimal, sin ceros de más). */
export function formatPercent(p: number): string {
  return String(Number(p)).replace(".", ",");
}

/** CSV (punto y coma, BOM para Excel): un turno por línea y el total al final. */
export function commissionsCsv(rows: CommissionRow[], timezone: string, currency: string): string {
  const lines = [csvLine(["Día", "Código", "Profesional", "Servicio", "Precio", "Adicionales", "Descuentos", "Base", "Comisión %", "Comisión", "Moneda"])];
  for (const r of rows) {
    lines.push(csvLine([
      ymdIn(new Date(r.starts_at), timezone), r.code, r.professional_name, r.service_name,
      minorToDecimal(Number(r.price_minor)), minorToDecimal(Number(r.extras_minor)), minorToDecimal(Number(r.discounts_minor)),
      minorToDecimal(Number(r.base_minor)), formatPercent(r.commission_percent), minorToDecimal(Number(r.commission_minor)), r.currency,
    ]));
  }
  const t = summarizeCommissions(rows);
  lines.push(csvLine(["Total", "", "", `${t.appointments} turnos`, "", "", "", minorToDecimal(t.base_minor), "", minorToDecimal(t.commission_minor), currency]));
  return "﻿" + lines.join("\r\n") + "\r\n";
}

/** "Del 1/12 al 31/12" o "1/12". */
export function periodLabel(desde: string, hasta: string): string {
  return desde === hasta ? formatDayShort(desde) : `Del ${formatDayShort(desde)} al ${formatDayShort(hasta)}`;
}
