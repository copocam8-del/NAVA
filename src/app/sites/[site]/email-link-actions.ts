"use server";

import { redirect } from "next/navigation";
import { openEmailLink } from "@/lib/email-link";
import { linkErrorPath } from "@/lib/email-link-rules";
import { currentStudio } from "@/lib/request";
import { serverSupabase } from "@/lib/supabase/server";
import { safeNext } from "@/lib/validation";

/**
 * Botón de la pantalla «Confirmar» (ver `confirmScreenPath` en src/lib/email-link-rules.ts):
 * recién acá se verifica el link del email, con el mismo `openEmailLink` que antes usaba el GET
 * de /auth/confirm (cierra la sesión abierta, verifica con `token_hash` y nunca deja ver otra
 * cuenta). Al ser una Server Action, Next rechaza envíos desde otro origen.
 */
function linkParams(formData: FormData): URLSearchParams {
  const tokenHash = formData.get("token_hash");
  const type = formData.get("type");
  const p = new URLSearchParams();
  if (typeof tokenHash === "string" && tokenHash.length <= 200) p.set("token_hash", tokenHash);
  if (typeof type === "string" && /^[a-z_]{1,20}$/.test(type)) p.set("type", type);
  return p;
}

/** Clientes: abre la sesión, crea o vincula la ficha en ESTA barbería (el del host) y sigue a `next`. */
export async function confirmClientEmailLinkAction(formData: FormData): Promise<void> {
  const studio = await currentStudio();
  if (!studio) redirect("/");
  const next = safeNext(formData.get("next"), "/mi-ficha");
  const supabase = await serverSupabase();
  const result = await openEmailLink(supabase, linkParams(formData), next);
  if (!result.ok) redirect(linkErrorPath(result.kind, result.reason, next));

  const { error: profileError } = await supabase.rpc("ensure_client_profile", { p_slug: studio.slug });
  if (profileError) console.error("ensure_client_profile", profileError.code, profileError.message);
  redirect(next);
}

/** Equipo de la barbería: abre la sesión y sigue a `next`; si el link no sirve, al login con el aviso. */
export async function confirmStaffEmailLinkAction(formData: FormData): Promise<void> {
  const next = safeNext(formData.get("next"), "/admin");
  const supabase = await serverSupabase();
  const result = await openEmailLink(supabase, linkParams(formData), next);
  if (!result.ok) redirect("/admin/login?error=link");
  redirect(next);
}
