import { addDays, ymdIn } from "@/lib/booking-format";

/**
 * Días cerrados (20261201000600): calendario del mes y qué día está cerrado y por qué. Solo arma la
 * vista; lo que se guarda lo valida y decide la base (set_closed_days).
 */
export type ClosedKind = "holiday" | "vacation" | "day_off";
export const CLOSED_KINDS: { value: ClosedKind; label: string }[] = [
  { value: "holiday", label: "Feriado" },
  { value: "vacation", label: "Vacaciones" },
  { value: "day_off", label: "Día libre" },
];

export type BlockRow = { id: string; professional_id: string | null; kind: string; period: string; all_day: boolean; note: string | null };

/** Un día del mes: abierto, cerrado y editable acá (un bloqueo de ese día y este alcance), o cerrado por otro bloqueo. */
export type DayState =
  | { state: "open" }
  | { state: "own"; kind: ClosedKind; note: string }
  | { state: "fixed"; reason: string };

/** «2026-12» → primer día; mes inválido → null. */
export function monthStart(value: unknown): string | null {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? `${value}-01` : null;
}

export function shiftMonth(first: string, delta: number): string {
  const [y, m] = first.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Semanas del mes (lunes a domingo); null en los huecos. */
export function monthGrid(first: string): (string | null)[][] {
  const [y, m] = first.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const cells: (string | null)[] = [...Array(lead).fill(null)];
  for (let i = 0; i < days; i++) cells.push(addDays(first, i));
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** «["2026-12-14 03:00:00+00","2026-12-15 03:00:00+00")» → los días locales que cubre. */
export function rangeDays(period: string, timezone: string): string[] {
  const m = /^[[(]"?([^",]+)"?,"?([^",]+)"?[)\]]$/.exec(period.trim());
  if (!m) return [];
  // Postgres escribe «2026-12-14 03:00:00+00»: JavaScript necesita «T» y el offset con minutos.
  const iso = (v: string) => v.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00");
  const a = new Date(iso(m[1])), b = new Date(iso(m[2]));
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return [];
  const from = ymdIn(a, timezone);
  const to = ymdIn(new Date(b.getTime() - 1), timezone);
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

const KIND_LABEL: Record<string, string> = { holiday: "Feriado", vacation: "Vacaciones", day_off: "Día libre", block: "Bloqueo" };

/**
 * Estado de cada día del mes para un alcance (professional null = todo el estudio). Para una
 * profesional, los días cerrados de todo el estudio se ven cerrados pero no se editan acá.
 */
export function monthStates(rows: BlockRow[], professional: string | null, first: string, timezone: string): Record<string, DayState> {
  const out: Record<string, DayState> = {};
  const inMonth = (d: string) => d.slice(0, 7) === first.slice(0, 7);
  for (const b of rows) {
    if (!b.all_day) continue;
    const days = rangeDays(b.period, timezone);
    const ownScope = b.professional_id === professional;
    if (ownScope && days.length === 1 && (b.kind === "holiday" || b.kind === "vacation" || b.kind === "day_off")) {
      if (inMonth(days[0])) out[days[0]] = { state: "own", kind: b.kind, note: b.note ?? "" };
      continue;
    }
    if (!ownScope && b.professional_id !== null) continue; // de otra profesional
    const reason = `${KIND_LABEL[b.kind] ?? "Cerrado"}${b.professional_id === null && professional ? " de todo el estudio" : ""}${days.length > 1 ? " (varios días: se edita en Bloqueos)" : ""}`;
    for (const d of days) if (inMonth(d) && out[d]?.state !== "own") out[d] = { state: "fixed", reason };
  }
  return out;
}
