import { describe, expect, it } from "vitest";
import { changeVsPrevious, compactNumber, linePoints, niceScale, parsePeriod, timeAgoEs } from "./chart-scale";

describe("gráficos del tablero (Sprint 12)", () => {
  it("escala redonda", () => {
    expect(niceScale(87)).toEqual({ max: 100, ticks: [0, 25, 50, 75, 100] });
    expect(niceScale(7).max).toBe(8);
    expect(niceScale(0)).toEqual({ max: 1, ticks: [0, 1] });
    expect(niceScale(1234567).max).toBeGreaterThanOrEqual(1234567);
  });

  it("números compactos para el eje", () => {
    expect(compactNumber(950)).toBe("950");
    expect(compactNumber(12000)).toBe("12 mil");
    expect(compactNumber(2_500_000)).toBe("2,5 M");
  });

  it("diferencia contra el período anterior", () => {
    expect(changeVsPrevious(112, 100)).toEqual({ pct: 12, dir: "up" });
    expect(changeVsPrevious(50, 100)).toEqual({ pct: 50, dir: "down" });
    expect(changeVsPrevious(10, 10)).toEqual({ pct: 0, dir: "same" });
    expect(changeVsPrevious(10, 0)).toBeNull();
  });

  it("puntos de la línea", () => {
    expect(linePoints([0, 5, 10], 100, 50, 10)).toEqual([[0, 50], [50, 25], [100, 0]]);
    expect(linePoints([3], 100, 50, 10)).toEqual([[50, 35]]);
  });

  it("hace cuánto", () => {
    const now = Date.parse("2026-11-20T12:00:00Z");
    expect(timeAgoEs("2026-11-20T11:59:30Z", now)).toBe("recién");
    expect(timeAgoEs("2026-11-20T11:55:00Z", now)).toBe("hace 5 min");
    expect(timeAgoEs("2026-11-20T09:00:00Z", now)).toBe("hace 3 h");
    expect(timeAgoEs("2026-11-18T12:00:00Z", now)).toBe("hace 2 días");
  });

  it("período del filtro", () => {
    expect(parsePeriod("7")).toBe(7);
    expect(parsePeriod("90")).toBe(90);
    expect(parsePeriod("15")).toBe(30);
    expect(parsePeriod(undefined)).toBe(30);
  });
});
