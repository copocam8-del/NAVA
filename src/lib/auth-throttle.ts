import "server-only";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { headers } from "next/headers";
import { publicEnv } from "@/lib/env";
import { throttleKey, clientIpFrom, FAIL_CLOSED_SECONDS, LIMITS, type ThrottleKind, waitMessage } from "@/lib/auth-throttle-rules";
import { reportError } from "@/lib/monitoring";

/**
 * Límite de intentos de acceso de los clientes (docs/acceso-clientas-plan.md A7).
 * Los contadores viven en la base (auth_rate_limits) y solo se tocan con las funciones
 * svc_auth_* y la clave de servidor: no es un flujo de usuaria que saltee RLS, es un
 * contador sin datos personales (solo hashes).
 */

function service() {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) return null;
  return createClient(publicEnv().NEXT_PUBLIC_SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function noService(): number {
  // En producción la clave es obligatoria (también la usan los pagos): sin ella no se
  // deja intentar. En desarrollo se avisa y se sigue.
  if (process.env.NODE_ENV === "production") {
    reportError("Falta SUPABASE_SECRET_KEY: el límite de intentos no puede funcionar");
    return FAIL_CLOSED_SECONDS;
  }
  console.warn("Sin SUPABASE_SECRET_KEY: límite de intentos desactivado (solo desarrollo)");
  return 0;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

async function keysFor(kind: ThrottleKind, email: string) {
  const ip = clientIpFrom(await headers(), process.env.CLIENT_IP_HEADER);
  return { email: sha(throttleKey(kind, "email", email)), ip: sha(throttleKey(kind, "ip", ip)) };
}

/** Segundos que falta esperar antes de intentar (0 = puede). */
export async function secondsBlocked(kind: ThrottleKind, email: string): Promise<number> {
  const db = service();
  if (!db) return noService();
  const k = await keysFor(kind, email);
  const { data, error } = await db.rpc("svc_auth_blocked", { p_keys: [k.email, k.ip] });
  if (error) {
    // Falla cerrado (S7): sin contador no se deja intentar.
    reportError("límite de intentos: svc_auth_blocked", error.code);
    return FAIL_CLOSED_SECONDS;
  }
  return Number(data ?? 0);
}

/** Cuenta un intento (fallido al ingresar; cualquiera al registrarse o recuperar). */
export async function countAttempt(kind: ThrottleKind, email: string): Promise<number> {
  const db = service();
  if (!db) return noService();
  const k = await keysFor(kind, email);
  const l = LIMITS[kind];
  const { data, error } = await db.rpc("svc_auth_hit", {
    p_hits: [
      { key: k.email, max: l.email, window_seconds: l.windowSeconds },
      { key: k.ip, max: l.ip, window_seconds: l.windowSeconds },
    ],
  });
  if (error) {
    reportError("límite de intentos: svc_auth_hit", error.code);
    return FAIL_CLOSED_SECONDS;
  }
  return Number(data ?? 0);
}

/** Un ingreso correcto borra los intentos fallidos de ese email (no los de la IP). */
export async function clearAttempts(kind: ThrottleKind, email: string): Promise<void> {
  const db = service();
  if (!db) return;
  const k = await keysFor(kind, email);
  const { error } = await db.rpc("svc_auth_clear", { p_keys: [k.email] });
  if (error) console.error("svc_auth_clear", error.code);
}

/**
 * Subidas del panel (Sprint 10 · §4): 60 por hora por persona. Devuelve el mensaje para mostrar
 * si hay que esperar, o null si puede subir (y cuenta el intento).
 */
export async function uploadBlocked(userId: string): Promise<string | null> {
  const wait = await secondsBlocked("upload", userId);
  if (wait > 0) return waitMessage(wait);
  await countAttempt("upload", userId);
  return null;
}
