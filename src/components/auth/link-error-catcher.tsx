"use client";

import { useEffect } from "react";
import { supabaseLinkError } from "@/lib/email-link-rules";

/**
 * Si Supabase devolvió un link de email con error (`#error_code=otp_expired…`, que el servidor
 * no ve), lo manda a /auth/confirm para cerrar la sesión abierta y mostrar «Reenviarme el link».
 * En la pantalla del error, solo limpia el `#`.
 */
export function LinkErrorCatcher() {
  useEffect(() => {
    const { pathname, search, hash } = window.location;
    const target = supabaseLinkError(pathname, search, hash);
    if (target) window.location.replace(target);
    else if (pathname.startsWith("/ingresar/link") && hash) history.replaceState(null, "", pathname + search);
  }, []);
  return null;
}
