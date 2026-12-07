import { NextResponse, type NextRequest } from "next/server";
import { supabaseLinkError } from "@/lib/email-link-rules";
import { publicEnv } from "@/lib/env";
import { classifyHost, isPlatformApiPath, rewritePath } from "@/lib/host";
import { isLocalHost, localFormActions, makeNonce, securityHeaders } from "@/lib/security-headers";
import { withSessionRefresh } from "@/lib/supabase/session";

/**
 * Enruta cada request según el host (ver src/lib/host.ts):
 *   {slug}.<raíz>        → /sites/{slug}/…   (sitio de la barbería y su panel en /admin)
 *   admin.<raíz>         → /platform/…       (NAVA Admin)
 *   <raíz>, www, render  → /…                (sitio de NAVA)
 *   dominio propio       → /sites/{dominio}/…
 *
 * Las rutas internas (/sites, /platform) dan 404 si se piden directo.
 * En los sitios de barberías y en NAVA Admin además refresca la sesión de Supabase.
 *
 * El proxy NO autoriza: cada página, Server Action y Route Handler vuelve a
 * verificar sesión y permisos.
 *
 * Además pone los encabezados de seguridad (Sprint 10 · §3) en TODAS las respuestas, con un
 * nonce nuevo por request: la CSP va también en el request para que Next aplique el nonce a sus
 * scripts.
 */
export async function proxy(request: NextRequest) {
  const env = publicEnv();
  const rawHost = request.headers.get("host");
  const kind = classifyHost(rawHost, env.NEXT_PUBLIC_ROOT_DOMAIN);
  const pathname = request.nextUrl.pathname;
  const target = rewritePath(kind, pathname);

  const nonce = makeNonce();
  const security = securityHeaders({
    nonce,
    dev: process.env.NODE_ENV === "development",
    local: isLocalHost(rawHost),
    supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
    hostKind: kind.kind,
    extraFormActions: localFormActions(process.env),
  });
  const csp = security["Content-Security-Policy"];
  const secure = (res: NextResponse) => {
    for (const [k, v] of Object.entries(security)) res.headers.set(k, v);
    return res;
  };
  // Headers del request con el nonce, armados en cada llamada: withSessionRefresh actualiza las
  // cookies del request antes de volver a armar la respuesta.
  const requestHeaders = () => {
    const h = new Headers(request.headers);
    h.set("x-nonce", nonce);
    h.set("content-security-policy", csp);
    return h;
  };

  if (target === null) {
    const url = request.nextUrl.clone();
    url.pathname = "/_not-found";
    return secure(NextResponse.rewrite(url, { status: 404, request: { headers: requestHeaders() } }));
  }

  // Webhooks y OAuth de pagos: sin sesión ni reescritura, en cualquier host.
  if (isPlatformApiPath(pathname)) return secure(NextResponse.next({ request: { headers: requestHeaders() } }));

  // Link de email que Supabase rechazó (`?error_code=otp_expired…`): nunca seguir de largo a la
  // página con la sesión que hubiera abierta; /auth/confirm la cierra y ofrece reenviar el link.
  if (kind.kind !== "root" && request.nextUrl.search) {
    const linkError = supabaseLinkError(pathname, request.nextUrl.search, "");
    if (linkError) {
      // Mismo origen que currentOrigin() (src/lib/request.ts): el host ya lo validó classifyHost.
      const host = (request.headers.get("host") ?? "").toLowerCase();
      const fwd = request.headers.get("x-forwarded-proto");
      const proto = fwd === "http" || fwd === "https" ? fwd : /(^|\.)localhost(:\d+)?$/.test(host) ? "http" : "https";
      return secure(NextResponse.redirect(`${proto}://${host}${linkError}`, 303));
    }
  }

  const url = request.nextUrl.clone();
  url.pathname = target;
  const makeResponse = () =>
    secure(target === pathname
      ? NextResponse.next({ request: { headers: requestHeaders() } })
      : NextResponse.rewrite(url, { request: { headers: requestHeaders() } }));

  if (kind.kind === "root") return makeResponse();
  return withSessionRefresh(request, makeResponse);
}

export const config = {
  // Todo menos archivos estáticos e imágenes optimizadas.
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest)$).*)",
  ],
};
