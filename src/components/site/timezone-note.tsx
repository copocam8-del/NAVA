"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * Misma hora en las dos zonas (en enero y en julio, por el horario de verano). Compara la hora y no el nombre:
 * Chrome informa «America/Buenos_Aires» y la barbería guarda «America/Argentina/Buenos_Aires» (son la misma).
 */
export function sameClock(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return ["2026-01-15T12:00:00Z", "2026-07-15T12:00:00Z"].every((iso) => {
      const f = (tz: string) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", day: "2-digit" }).format(new Date(iso));
      return f(a) === f(b);
    });
  } catch {
    return false;
  }
}

/** Si el dispositivo está en otra zona horaria que la barbería, lo aclara (B14). */
export function TimezoneNote({ timezone, label }: { timezone: string; label: string }) {
  const deviceTz = useSyncExternalStore(
    subscribe,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => timezone,
  );
  if (sameClock(deviceTz, timezone)) return null;
  return (
    <p role="note" className="rounded-2xl border border-border bg-[#1a1817]/85 p-3.5 text-sm text-foreground">
      Los horarios están en {label}, la de la barbería.
    </p>
  );
}
