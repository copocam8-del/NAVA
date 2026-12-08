import { describe, expect, it } from "vitest";
import { monthGrid, monthStart, monthStates, rangeDays, shiftMonth } from "./closed-days";

const TZ = "America/Argentina/Buenos_Aires";
const block = (over: Partial<Parameters<typeof monthStates>[0][number]>) => ({
  id: "x", professional_id: null, kind: "holiday", period: '["2026-12-08 03:00:00+00","2026-12-09 03:00:00+00")', all_day: true, note: null, ...over,
});

describe("días cerrados: calendario del mes", () => {
  it("arma las semanas de lunes a domingo y pasa de mes", () => {
    const weeks = monthGrid("2026-12-01");
    expect(weeks[0]).toEqual([null, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(shiftMonth("2026-12-01", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01-01", -1)).toBe("2025-12");
    expect(monthStart("2026-12")).toBe("2026-12-01");
    expect(monthStart("2026-13")).toBeNull();
  });
  it("lee los días que cubre un bloqueo (en la hora de la barbería)", () => {
    expect(rangeDays('["2026-12-08 03:00:00+00","2026-12-09 03:00:00+00")', TZ)).toEqual(["2026-12-08"]);
    expect(rangeDays('["2026-12-21 03:00:00+00","2026-12-25 03:00:00+00")', TZ)).toEqual(["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]);
    expect(rangeDays("basura", TZ)).toEqual([]);
  });
  it("un día propio se edita; uno de varios días o de toda la barbería se ve cerrado pero no se edita acá", () => {
    const rows = [
      block({ note: "Inmaculada" }),
      block({ id: "v", professional_id: "caro", kind: "vacation", period: '["2026-12-21 03:00:00+00","2026-12-25 03:00:00+00")' }),
      block({ id: "s", professional_id: "sofi", kind: "day_off", period: '["2026-12-10 03:00:00+00","2026-12-11 03:00:00+00")' }),
    ];
    const studio = monthStates(rows, null, "2026-12-01", TZ);
    expect(studio["2026-12-08"]).toEqual({ state: "own", kind: "holiday", note: "Inmaculada" });
    expect(studio["2026-12-21"]).toBeUndefined(); // vacaciones de Lucas: no son de la barbería
    const caro = monthStates(rows, "caro", "2026-12-01", TZ);
    expect(caro["2026-12-08"]).toEqual({ state: "fixed", reason: "Feriado de toda la barbería" });
    expect(caro["2026-12-22"]).toEqual({ state: "fixed", reason: "Vacaciones (varios días: se edita en Bloqueos)" });
    expect(caro["2026-12-10"]).toBeUndefined(); // el día libre de Mateo
  });
});
