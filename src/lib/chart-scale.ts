/**
 * Cálculos de los gráficos del tablero (Sprint 12 · B8). Puros y testeables.
 */

/** Máximo «redondo» para el eje (1, 2, 2,5, 5 × 10ⁿ) y sus marcas. */
export function niceScale(max: number, ticks = 4): { max: number; ticks: number[] } {
  if (!Number.isFinite(max) || max <= 0) return { max: 1, ticks: [0, 1] };
  const raw = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) out.push(Math.round(v * 1000) / 1000);
  return { max: top, ticks: out };
}

/** Etiqueta corta para el eje: 1.200 / 12 mil / 1,2 M. */
export function compactNumber(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toLocaleString("es-AR", { maximumFractionDigits: 1 })} M`;
  if (abs >= 10_000) return `${(n / 1000).toLocaleString("es-AR", { maximumFractionDigits: 0 })} mil`;
  return n.toLocaleString("es-AR", { maximumFractionDigits: 0 });
}

/** Diferencia contra el período anterior: { pct: 12, dir: "up" } o null si no hay con qué comparar. */
export function changeVsPrevious(current: number, previous: number): { pct: number; dir: "up" | "down" | "same" } | null {
  if (!Number.isFinite(previous) || previous <= 0) return null;
  const pct = Math.round(((current - previous) / previous) * 100);
  return { pct: Math.abs(pct), dir: pct > 0 ? "up" : pct < 0 ? "down" : "same" };
}

/** Puntos de una línea en un área w×h (y crece hacia abajo). */
export function linePoints(values: number[], w: number, h: number, max: number): [number, number][] {
  if (values.length === 0) return [];
  const step = values.length > 1 ? w / (values.length - 1) : 0;
  return values.map((v, i) => [values.length > 1 ? i * step : w / 2, h - (max > 0 ? (v / max) * h : 0)]);
}

/** «hace 5 min» / «hace 3 h» / «hace 2 días». */
export function timeAgoEs(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "recién";
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return `hace ${d} ${d === 1 ? "día" : "días"}`;
}

/** Período del filtro: 7, 30 o 90 (cualquier otra cosa → 30). */
export function parsePeriod(v: unknown): 7 | 30 | 90 {
  const n = Number(v);
  return n === 7 || n === 90 ? n : 30;
}
