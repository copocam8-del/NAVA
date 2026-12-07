/** Reglas puras de los links de email (sin Supabase; las usan las rutas y los tests). */

export type LinkKind = "signup" | "recovery";

/** Qué link era: recuperar la contraseña o confirmar la cuenta (para reenviar el correcto). */
export function linkKind(type: string | null, next: string): LinkKind {
  if (type === "recovery") return "recovery";
  if (type) return "signup";
  return next.includes("nueva-clave") || next.includes("restablecer") ? "recovery" : "signup";
}

/** Mensaje para la pantalla de link inválido, según lo que dijo Supabase. */
export function linkErrorMessage(reason: string | null | undefined, kind: LinkKind = "signup"): string {
  if (reason === "otro_navegador") {
    return kind === "recovery"
      ? "Abriste el link en un navegador distinto del que usaste para pedirlo. Pedí uno nuevo y abrilo en ese mismo navegador."
      : "Abriste el link en un navegador distinto del que usaste para registrarte. Tu email ya quedó confirmado: ingresá con tu email y contraseña.";
  }
  if (reason === "otp_expired" || reason === "access_denied") {
    return "El link venció o ya se usó. Cada link sirve una sola vez y por un rato.";
  }
  return "El link no es válido. Puede estar incompleto (si lo copiaste, copialo entero) o ya se usó.";
}

/**
 * `true` solo mientras los emails salgan con el link por defecto de Supabase (`?code=`, sirve
 * únicamente en el navegador donde se pidió). Con el SMTP propio (Resend) y las plantillas de
 * supabase/templates/ cargadas, los links usan `token_hash` y sirven en cualquier navegador:
 * `false`. ANTES de desplegar esto, las plantillas tienen que estar cargadas en Supabase.
 */
export const EMAIL_LINK_SAME_BROWSER = false;

/** Aviso que acompaña a «te enviamos un email». */
export const sameBrowserHint = EMAIL_LINK_SAME_BROWSER
  ? " Abrí el link en este mismo navegador."
  : " Podés abrirlo en cualquier navegador o en el celular.";

/**
 * Pantalla «Confirmar» de un link con `token_hash` (plantillas de supabase/templates/).
 * Outlook/Hotmail y los antivirus de correo abren los links solos para revisarlos: si
 * `/auth/confirm` verificara al abrirse, gastarían el link antes que la persona. Por eso el GET
 * solo muestra un botón y se verifica recién al tocarlo (POST, Server Action).
 * Devuelve la ruta de esa pantalla, o null si el link no es de ese tipo (`code` por defecto de
 * Supabase, que ya se verificó del lado de Supabase, o un link con error).
 */
export function confirmScreenPath(base: "" | "/admin", params: URLSearchParams, next: string): string | null {
  if (params.get("error_code") || params.get("error") || params.get("code")) return null;
  const tokenHash = params.get("token_hash");
  const type = params.get("type");
  if (!tokenHash || !type || tokenHash.length > 200 || !/^[a-z_]{1,20}$/.test(type)) return null;
  const q = new URLSearchParams({ token_hash: tokenHash, type, next });
  return `${base}/${base ? "confirmar-link" : "ingresar/confirmar"}?${q.toString()}`;
}

/** Ruta de la pantalla de link inválido del sitio de una barbería. */
export function linkErrorPath(kind: LinkKind, reason: string, next: string): string {
  const q = new URLSearchParams({ tipo: kind, motivo: reason.slice(0, 40) });
  if (next !== "/mi-ficha") q.set("next", next);
  return `/ingresar/link?${q.toString()}`;
}

/**
 * Si la URL que se abrió trae un error de un link de Supabase (en la query o en el `#`),
 * devuelve a dónde mandarla para mostrarlo; si no, null. La query la mira el proxy (antes de
 * mostrar nada); el `#` solo lo ve el navegador (LinkErrorCatcher).
 */
export function supabaseLinkError(pathname: string, search: string, hash: string): string | null {
  if (pathname.startsWith("/ingresar/link") || pathname.endsWith("/auth/confirm") || pathname.endsWith("/auth/callback")) return null;
  for (const raw of [search, hash]) {
    const p = new URLSearchParams(raw.replace(/^[?#]/, ""));
    const code = p.get("error_code");
    if (code || (p.get("error") && p.get("error_description"))) {
      const q = new URLSearchParams({ error_code: (code ?? p.get("error") ?? "invalid").slice(0, 40) });
      if (pathname.includes("nueva-clave") || pathname.includes("restablecer")) q.set("type", "recovery");
      return `${pathname.startsWith("/admin") ? "/admin" : ""}/auth/confirm?${q.toString()}`;
    }
  }
  return null;
}
