import "server-only";
import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/env";

/**
 * Eventos de operación para el tablero de NAVA Admin (Sprint 12 · B7): latidos, backups y errores.
 * Se escriben con la clave de servidor en `ops_events` (solo NAVA Admin los lee). Nunca rompen la app.
 */
export async function recordOps(kind: "heartbeat" | "backup" | "error", ok: boolean, data: Record<string, unknown> = {}): Promise<boolean> {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) return false;
  try {
    const db = createClient(publicEnv().NEXT_PUBLIC_SUPABASE_URL, key, { auth: { persistSession: false } });
    const { error } = await db.rpc("svc_ops_record", { p_kind: kind, p_ok: ok, p_data: data });
    return !error;
  } catch {
    return false;
  }
}

/** Authorization: Bearer <CRON_SECRET>, comparado en tiempo constante. */
export function cronAuthorized(header: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return got.length === expected.length && timingSafeEqual(got, expected);
}
