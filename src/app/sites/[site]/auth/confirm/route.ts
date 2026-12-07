import { NextResponse, type NextRequest } from "next/server";
import { openEmailLink } from "@/lib/email-link";
import { confirmScreenPath, linkErrorPath } from "@/lib/email-link-rules";
import { currentOrigin, currentStudio } from "@/lib/request";
import { serverSupabase } from "@/lib/supabase/server";
import { safeNext } from "@/lib/validation";

/**
 * Destino de los links de email de los clientes (confirmar la cuenta, recuperar la
 * contraseña): `?token_hash=…&type=signup|recovery&next=…` (supabase/templates/).
 * Funciona en cualquier navegador o dispositivo (ver src/lib/email-link.ts). Cierra la sesión
 * que hubiera abierta, abre la de la cuenta del link, crea o vincula la ficha en ESTA barbería
 * (el del host) y redirige a `next`. Si el link no sirve: pantalla con «Reenviarme el link».
 *
 * Con `token_hash` este GET NO verifica: manda a /ingresar/confirmar, que muestra el botón
 * «Confirmar mi cuenta» / «Elegir contraseña nueva» y verifica al tocarlo (los antivirus de
 * correo abren los links solos y los gastarían). Ver `confirmScreenPath`.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const origin = await currentOrigin();
  const studio = await currentStudio();
  const next = safeNext(params.get("next"), "/mi-ficha");
  if (!studio) return NextResponse.redirect(`${origin}/`);

  const screen = confirmScreenPath("", params, next);
  if (screen) return NextResponse.redirect(`${origin}${screen}`, 303);

  const supabase = await serverSupabase();
  const result = await openEmailLink(supabase, params, next);
  if (!result.ok) return NextResponse.redirect(`${origin}${linkErrorPath(result.kind, result.reason, next)}`);

  const { error: profileError } = await supabase.rpc("ensure_client_profile", { p_slug: studio.slug });
  if (profileError) console.error("ensure_client_profile", profileError.code, profileError.message);
  return NextResponse.redirect(`${origin}${next}`);
}
