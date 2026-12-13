/**
 * Fechas y horas de las reservas, SIEMPRE en la hora de la barbería (B14), nunca en la
 * del dispositivo del cliente. Funciones puras (sirven en servidor y cliente).
 */

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-11-16" válido (también como fecha real). */
export function isYmd(value: unknown): value is string {
  if (typeof value !== "string" || !YMD.test(value)) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Fecha local (YYYY-MM-DD) de un instante en la zona de la barbería. */
export function ymdIn(instant: Date | string, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(instant));
}

export function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "14:00" en la hora de la barbería. */
export function formatTime(instant: Date | string, timezone: string): string {
  return new Intl.DateTimeFormat("es-AR", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false })
    .format(new Date(instant));
}

/** Etiqueta corta de un día (YYYY-MM-DD): "lun 16 nov". */
export function formatDayShort(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  return new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" })
    .format(d)
    .replace(/\./g, "")
    .replace(",", "");
}

/** Chip de un día (YYYY-MM-DD), como `pantallas-2`: { weekday: "Lun", day: "08" }. */
export function formatDayChip(ymd: string): { weekday: string; day: string } {
  const d = new Date(`${ymd}T12:00:00Z`);
  const wd = new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", weekday: "short" }).format(d).replace(/\./g, "");
  return { weekday: wd.charAt(0).toUpperCase() + wd.slice(1), day: ymd.slice(8, 10) };
}

/** "lunes 16 de noviembre, 14:00" en la hora de la barbería. */
export function formatDateTimeLong(instant: Date | string, timezone: string): string {
  const day = new Intl.DateTimeFormat("es-AR", { timeZone: timezone, weekday: "long", day: "numeric", month: "long" })
    .format(new Date(instant));
  return `${day.replace(",", "")}, ${formatTime(instant, timezone)}`;
}

/** "Lun. 14 Dic · 16:30 hs" en la hora de la barbería (tarjeta del próximo turno, como la referencia). */
export function formatDayTimeShort(instant: Date | string, timezone: string): string {
  const parts = new Intl.DateTimeFormat("es-AR", { timeZone: timezone, weekday: "short", day: "numeric", month: "short" })
    .formatToParts(new Date(instant));
  const get = (t: string) => (parts.find((p) => p.type === t)?.value ?? "").replace(/\./g, "");
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
  return `${cap(get("weekday"))}. ${get("day")} ${cap(get("month"))} · ${formatTime(instant, timezone)} hs`;
}

/** Nombre corto de la zona para aclararla ("hora de Buenos Aires"). */
export function timezoneLabel(timezone: string): string {
  const city = timezone.split("/").pop() ?? timezone;
  return `hora de ${city.replace(/_/g, " ")}`;
}

/** Instante ISO válido (para el parámetro del horario elegido). */
export function parseInstant(value: unknown): Date | null {
  if (typeof value !== "string" || value.length > 40) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "any" = cualquiera disponible; si no, un uuid de barbero. */
export type ProChoice = "any" | string;

export function parseProChoice(value: unknown): ProChoice | null {
  if (value === "any") return "any";
  if (typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) return value;
  return null;
}

/** URLs de los pasos del flujo de reserva (cada paso es una URL: funciona "atrás"). */
export function stepUrl(serviceId: string, opts: { pro?: ProChoice; day?: string } = {}): string {
  const q = new URLSearchParams();
  if (opts.pro) q.set("p", opts.pro);
  if (opts.day) q.set("dia", opts.day);
  const qs = q.toString();
  return `/reservar/${serviceId}${qs ? `?${qs}` : ""}`;
}

export function confirmUrl(serviceId: string, pro: ProChoice, startsAt: string): string {
  const q = new URLSearchParams({ s: serviceId, p: pro, t: startsAt });
  return `/reservar/confirmar?${q.toString()}`;
}

/** Desplazamiento (ms) de una zona horaria en un instante dado. */
function tzOffsetMs(instant: number, timezone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(new Date(instant)).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - instant;
}

/**
 * Fecha y hora LOCALES de la barbería ("2026-11-16", "14:00") → instante ISO.
 * Sirve para el turno manual del panel. null si la fecha u hora no son válidas.
 */
export function localToInstant(ymd: string, hhmm: string, timezone: string): string | null {
  if (!isYmd(ymd) || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(":").map(Number);
  if (h > 23 || m > 59) return null;
  const [y, mo, d] = ymd.split("-").map(Number);
  const naive = Date.UTC(y, mo - 1, d, h, m);
  let guess = naive - tzOffsetMs(naive, timezone);
  guess = naive - tzOffsetMs(guess, timezone); // segunda pasada por cambios de horario
  return new Date(guess).toISOString();
}
