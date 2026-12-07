import "server-only";
import { cache } from "react";
import { isMfaFresh } from "@/lib/mfa-rules";
import { serverSupabase } from "@/lib/supabase/server";

/**
 * Estado de los dos pasos de la sesión actual (Sprint 10 · §5). `getAuthenticatorAssuranceLevel`
 * lee la sesión de las cookies (sin ir a la red); la base vuelve a exigirlo en cada consulta.
 */
export const sessionMfa = cache(async (): Promise<{ fresh: boolean; aal: string | null }> => {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !data) return { fresh: false, aal: null };
  const methods = (data.currentAuthenticationMethods as unknown[]).flatMap((m) =>
    m && typeof m === "object" && "method" in m ? [{ method: String((m as { method: unknown }).method), timestamp: Number((m as { timestamp?: unknown }).timestamp) || 0 }] : []);
  return { fresh: isMfaFresh(data.currentLevel, methods), aal: data.currentLevel };
});

export type MfaFactor = { id: string; name: string; createdAt: string };

/** Celulares registrados y verificados (TOTP) de la persona. */
export async function verifiedFactors(): Promise<MfaFactor[]> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error || !data) return [];
  return data.totp
    .filter((f) => f.status === "verified")
    .map((f) => ({ id: f.id, name: (f.friendly_name || "Celular").replace(/ · [a-z0-9]+$/, ""), createdAt: f.created_at }));
}
