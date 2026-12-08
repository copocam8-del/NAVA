import { describe, expect, it } from "vitest";
import { type CommissionRow, commissionsCsv, formatPercent, summarizeCommissions } from "./commission-report";

const row = (over: Partial<CommissionRow>): CommissionRow => ({
  appointment_id: "a", code: "ABC234", starts_at: "2026-12-05T13:00:00Z", professional_id: "p1", professional_name: "Mateo",
  service_name: "Corte clásico", price_minor: 1500000, extras_minor: 200000, discounts_minor: 50000, base_minor: 1650000,
  commission_percent: 40, commission_minor: 660000, currency: "ARS", ...over,
});
const rows = [
  row({}),
  row({ appointment_id: "b", professional_id: "p2", professional_name: "Lucas", base_minor: 1500000, commission_percent: 25.5, commission_minor: 382500, extras_minor: 0, discounts_minor: 0 }),
  row({ appointment_id: "c", base_minor: 1000000, commission_percent: 10, commission_minor: 100000 }),
];

describe("comisiones", () => {
  it("suma por barbero (ordenadas por nombre) y en total", () => {
    const s = summarizeCommissions(rows);
    expect(s.professionals.map((p) => [p.professional_name, p.appointments, p.base_minor, p.commission_minor]))
      .toEqual([["Lucas", 1, 1500000, 382500], ["Mateo", 2, 2650000, 760000]]);
    expect([s.appointments, s.base_minor, s.commission_minor]).toEqual([3, 4150000, 1142500]);
  });
  it("sin turnos, todo en cero", () => {
    expect(summarizeCommissions([])).toEqual({ professionals: [], appointments: 0, base_minor: 0, commission_minor: 0 });
  });
  it("porcentaje con coma", () => {
    expect(formatPercent(25.5)).toBe("25,5");
    expect(formatPercent(40)).toBe("40");
  });
  it("CSV: un turno por línea, día de la barbería y total al final", () => {
    const csv = commissionsCsv(rows, "America/Argentina/Buenos_Aires", "ARS");
    const lines = csv.replace("﻿", "").trim().split("\r\n");
    expect(lines[0]).toBe("Día;Código;Barbero;Servicio;Precio;Adicionales;Descuentos;Base;Comisión %;Comisión;Moneda");
    expect(lines[1]).toBe("2026-12-05;ABC234;Mateo;Corte clásico;15000,00;2000,00;500,00;16500,00;40;6600,00;ARS");
    expect(lines[2]).toContain(";25,5;3825,00;ARS");
    expect(lines.at(-1)).toBe("Total;;;3 turnos;;;;41500,00;;11425,00;ARS");
  });
  it("CSV: un nombre que empieza con = no se vuelve fórmula", () => {
    expect(commissionsCsv([row({ professional_name: "=HYPERLINK()" })], "America/Argentina/Buenos_Aires", "ARS")).toContain("'=HYPERLINK()");
  });
});
