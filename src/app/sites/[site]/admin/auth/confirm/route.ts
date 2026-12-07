import { NextResponse, type NextRequest } from "next/server";
import { openEmailLink } from "@/lib/email-link";
import { confirmScreenPath } from "@/lib/email-link-rules";
import { currentOrigin } from "@/lib/request";
import { serverSupabase } from "@/lib/supabase/server";
import { safeNext } from "@/lib/validation";

/**
 * Destino de los links de email del equipo (recuperar contraseña, confirmar cuenta):
 * `?token_hash=…&type=…&next=…` (supabase/templates/). Funciona en cualquier navegador y cierra
 * antes la sesión que hubiera abierta (ver src/lib/email-link.ts). Si el link no sirve, vuelve
 * al login con el aviso, sin sesión.
 *
 * Con `token_hash` este GET NO verifica: manda a /admin/confirmar-link, que verifica recién al
 * tocar el botón (ver `confirmScreenPath`).
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const origin = await currentOrigin();
  const next = safeNext(params.get("next"), "/admin");
  const screen = confirmScreenPath("/admin", params, next);
  if (screen) return NextResponse.redirect(`${origin}${screen}`, 303);
  const supabase = await serverSupabase();
  const result = await openEmailLink(supabase, params, next);
  if (!result.ok) return NextResponse.redirect(`${origin}/admin/login?error=link`);
  return NextResponse.redirect(`${origin}${next}`);
}
