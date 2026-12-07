"use server";

import { redirect } from "next/navigation";
import type { FormState } from "@/components/form/form";
import { getUser } from "@/lib/auth";
import { countAttempt, clearAttempts, secondsBlocked } from "@/lib/auth-throttle";
import { waitMessage } from "@/lib/auth-throttle-rules";
import { sessionMfa, verifiedFactors } from "@/lib/mfa";
import { factorName, parseTotpCode } from "@/lib/mfa-rules";
import { serverSupabase } from "@/lib/supabase/server";
import { safeNext } from "@/lib/validation";

/**
 * Verificación en dos pasos (Sprint 10 · §5), para el panel de los estudios y para Cleo Admin.
 * Todo pasa por Supabase Auth con la sesión de la persona: la app no guarda secretos.
 * El código se limita a 5 intentos cada 15 minutos por cuenta.
 */

export type EnrollState = { error?: string; ok?: string; factorId?: string; qr?: string; secret?: string } | undefined;

const WRONG = "El código no es correcto. Fijate que sea el que muestra ahora la app (cambia cada 30 segundos).";

async function throttled(userId: string): Promise<string | null> {
  const wait = await secondsBlocked("mfa", userId);
  return wait > 0 ? waitMessage(wait) : null;
}

/** «Empezar»: registra un celular nuevo (sin verificar) y devuelve el QR y la clave. */
export async function startEnrollAction(_prev: EnrollState, fd: FormData): Promise<EnrollState> {
  const user = await getUser();
  if (!user) return { error: "Tu sesión venció. Volvé a ingresar." };
  const supabase = await serverSupabase();
  // Los intentos anteriores que quedaron sin terminar se borran (Auth no deja dos con el mismo nombre).
  const { data: list } = await supabase.auth.mfa.listFactors();
  for (const f of list?.all ?? []) {
    if (f.factor_type === "totp" && f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const existing = (list?.totp ?? []).filter((f) => f.status === "verified").length;
  if (existing >= 2) return { error: "Ya tenés dos celulares registrados. Quitá uno para sumar otro." };
  const name = factorName(fd.get("name"), existing === 0 ? "Mi celular" : "Celular de respaldo");
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `${name} · ${Date.now().toString(36)}`, issuer: "Cleo" });
  if (error || !data) {
    console.error("mfa.enroll", error?.code, error?.message);
    return { error: "No pudimos empezar. Probá de nuevo en un rato." };
  }
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

/**
 * Confirma el celular nuevo con el primer código (queda verificado y la sesión pasa a aal2).
 * El factor sale del formulario: `useActionState` fija su estado inicial en el primer render (cuando
 * todavía no había QR), así que no se puede comparar con el estado anterior. Supabase solo verifica
 * factores de la sesión de esta persona, así que un id ajeno o viejo falla igual.
 */
export async function verifyEnrollAction(_prev: EnrollState, fd: FormData): Promise<EnrollState> {
  const user = await getUser();
  if (!user) return { error: "Tu sesión venció. Volvé a ingresar." };
  const factorId = String(fd.get("factor_id") ?? "");
  const keep = { factorId };
  const code = parseTotpCode(fd.get("code"));
  if (!/^[0-9a-f-]{36}$/i.test(factorId)) return { error: "Empezá de nuevo: recargá la página." };
  if (!code) return { ...keep, error: "Escribí los 6 números que muestra la app." };
  const blocked = await throttled(user.id);
  if (blocked) return { ...keep, error: blocked };
  const supabase = await serverSupabase();
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) {
    const after = await countAttempt("mfa", user.id);
    return { ...keep, error: after > 0 ? waitMessage(after) : WRONG };
  }
  await clearAttempts("mfa", user.id);
  redirect(safeNext(fd.get("next"), "/admin"));
}

/** Código de cada ingreso (o cada 30 días). */
export async function verifyCodeAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await getUser();
  if (!user) return { error: "Tu sesión venció. Volvé a ingresar." };
  const code = parseTotpCode(fd.get("code"));
  if (!code) return { error: "Escribí los 6 números que muestra la app." };
  const blocked = await throttled(user.id);
  if (blocked) return { error: blocked };
  const factors = await verifiedFactors();
  if (factors.length === 0) return { error: "Todavía no registraste un celular. Recargá la página." };
  const supabase = await serverSupabase();
  // Con dos celulares, sirve el código de cualquiera.
  for (const f of factors) {
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: f.id, code });
    if (!error) {
      await clearAttempts("mfa", user.id);
      redirect(safeNext(fd.get("next"), "/admin"));
    }
  }
  const after = await countAttempt("mfa", user.id);
  return { error: after > 0 ? waitMessage(after) : WRONG };
}

/** Quitar un celular (pide la sesión verificada; nunca deja a una dueña o encargada sin ninguno). */
export async function removeFactorAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await getUser();
  if (!user) return { error: "Tu sesión venció. Volvé a ingresar." };
  if (!(await sessionMfa()).fresh) return { error: "Primero confirmá con el código de tu celular." };
  const factorId = String(fd.get("factor_id") ?? "");
  const factors = await verifiedFactors();
  if (!factors.some((f) => f.id === factorId)) return { error: "No encontramos ese celular." };
  if (fd.get("required") === "1" && factors.length <= 1) {
    return { error: "Tu rol necesita los dos pasos: sumá otro celular antes de quitar este." };
  }
  const supabase = await serverSupabase();
  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) return { error: "No pudimos quitarlo. Probá de nuevo." };
  // Cambió la seguridad de la cuenta: se cierran las demás sesiones (S11).
  await supabase.auth.signOut({ scope: "others" });
  return { ok: "Listo: quitamos ese celular y cerramos tu sesión en los otros dispositivos." };
}

/** «Cerrar sesión en los otros dispositivos». */
export async function signOutOthersAction(): Promise<FormState> {
  const user = await getUser();
  if (!user) return { error: "Tu sesión venció. Volvé a ingresar." };
  const supabase = await serverSupabase();
  const { error } = await supabase.auth.signOut({ scope: "others" });
  if (error) return { error: "No pudimos cerrar las otras sesiones. Probá de nuevo." };
  return { ok: "Listo: cerramos tu sesión en todos los otros dispositivos." };
}
