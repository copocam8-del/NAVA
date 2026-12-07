import "server-only";
import type { EmailOtpType, SupabaseClient } from "@supabase/supabase-js";
import { linkKind, type LinkKind } from "./email-link-rules";

/**
 * Abre la sesión de un link de email (confirmar cuenta, recuperar contraseña).
 *
 * - `?token_hash=…&type=…` (plantillas de supabase/templates/): `verifyOtp` no depende del
 *   navegador; sirve en otro navegador, en la app de Gmail o en el celular.
 * - `?code=…` (link por defecto de Supabase, el que sale mientras no se puedan cargar las
 *   plantillas): Supabase ya verificó el email y el código se canjea con el verificador PKCE que
 *   quedó en una cookie del navegador donde se pidió. En otro navegador falla
 *   (`otro_navegador`: la cuenta igual quedó confirmada).
 * - `?error=…&error_code=…` (Supabase ya rechazó el link): link inválido.
 *
 * Nunca se muestran datos de otra cuenta: con `token_hash` o con error se cierra ANTES la sesión
 * abierta en este navegador (solo esta, no las de otros dispositivos). Con `code` NO se puede
 * cerrar antes, porque `signOut` también borra los verificadores PKCE: se canjea primero (la
 * sesión nueva reemplaza a la anterior) y, si falla, se cierra la sesión. Si el link falla,
 * siempre queda sin sesión.
 */
export type EmailLinkResult = { ok: true } | { ok: false; reason: string; kind: LinkKind };

const OTP_TYPES: EmailOtpType[] = ["signup", "recovery", "invite", "magiclink", "email_change", "email"];

export async function openEmailLink(supabase: SupabaseClient, params: URLSearchParams, next: string): Promise<EmailLinkResult> {
  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  const type = params.get("type") as EmailOtpType | null;
  const kind = linkKind(type, next);
  const signOut = () => supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  const fail = async (reason: string): Promise<EmailLinkResult> => {
    await signOut();
    return { ok: false, reason, kind };
  };

  const supabaseError = params.get("error_code") ?? params.get("error");
  if (supabaseError) return fail(supabaseError);

  if (tokenHash && type && OTP_TYPES.includes(type)) {
    await signOut();
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    return error ? fail(error.code ?? "invalid") : { ok: true };
  }
  if (code) {
    const flowId = params.get("sb_flow_id");
    const { error } = await supabase.auth.exchangeCodeForSession(code, flowId ? { flowId } : undefined);
    if (!error) return { ok: true };
    return fail(error.code === "pkce_code_verifier_not_found" ? "otro_navegador" : (error.code ?? "invalid"));
  }
  return fail("invalid");
}
