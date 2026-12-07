/**
 * Horarios fijos (20261201000400): las horas de inicio por día de la semana, escritas como
 * «10:00, 12:00, 16:00». Solo da formato y valida para mostrar errores claros: la base vuelve a
 * validar (múltiplos de 5 minutos, días 1 a 7) y es la que decide qué horarios se ofrecen.
 */

/** Días en ISO (1 = lunes … 7 = domingo), como en la base. */
export const WEEKDAYS = [
  { iso: 1, label: "Lunes" },
  { iso: 2, label: "Martes" },
  { iso: 3, label: "Miércoles" },
  { iso: 4, label: "Jueves" },
  { iso: 5, label: "Viernes" },
  { iso: 6, label: "Sábado" },
  { iso: 7, label: "Domingo" },
] as const;

export const MAX_TIMES_PER_DAY = 48;

export type FixedTime = { weekday: number; minute: number };

export function formatMinute(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** «10, 12:30 y 16hs» → [600, 750, 960] (ordenadas, sin repetir) o un error para mostrar. */
export function parseDayTimes(text: string, dayLabel: string): { minutes: number[] } | { error: string } {
  const tokens = text.toLowerCase().replace(/\s+y\s+/g, ",").split(/[\s,;]+/).map((t) => t.replace(/(hs|h)$/, "")).filter(Boolean);
  const out = new Set<number>();
  for (const t of tokens) {
    const m = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(t);
    if (!m) return { error: `${dayLabel}: «${t}» no es una hora. Escribilas así: 10:00, 12:30, 16:00.` };
    const h = Number(m[1]);
    const min = Number(m[2] ?? "0");
    if (h > 23 || min > 59) return { error: `${dayLabel}: «${t}» no es una hora válida.` };
    if (min % 5 !== 0) return { error: `${dayLabel}: las horas van en pasos de 5 minutos («${t}»).` };
    out.add(h * 60 + min);
  }
  if (out.size > MAX_TIMES_PER_DAY) return { error: `${dayLabel}: hasta ${MAX_TIMES_PER_DAY} horarios por día.` };
  return { minutes: [...out].sort((a, b) => a - b) };
}

/** Los 7 campos del formulario (d1 … d7) → lista para set_fixed_start_times, o el primer error. */
export function parseWeek(read: (name: string) => unknown): { times: FixedTime[] } | { error: string } {
  const times: FixedTime[] = [];
  for (const d of WEEKDAYS) {
    const raw = read(`d${d.iso}`);
    const r = parseDayTimes(typeof raw === "string" ? raw.slice(0, 600) : "", d.label);
    if ("error" in r) return r;
    for (const minute of r.minutes) times.push({ weekday: d.iso, minute });
  }
  return { times };
}

/** Filas de la base → texto de cada día ({1: "10:00, 12:00"}). */
export function weekText(rows: { weekday: number; start_minute: number }[]): Record<number, string> {
  const out: Record<number, string> = {};
  for (const d of WEEKDAYS) {
    out[d.iso] = rows.filter((r) => r.weekday === d.iso).map((r) => r.start_minute).sort((a, b) => a - b).map(formatMinute).join(", ");
  }
  return out;
}
