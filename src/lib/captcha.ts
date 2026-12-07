/**
 * Token del captcha (Sprint 10 · §4). Supabase lo verifica con Turnstile cuando el captcha está
 * activo en su panel (también para llamadas directas con la clave pública, S2). Acá solo se lee
 * del formulario y, si el captcha está configurado y falta, se corta antes con un mensaje claro.
 */
export const CAPTCHA_MISSING = "No pudimos comprobar que no sos un robot. Recargá la página y probá de nuevo.";

export function captchaEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return !!env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
}

/** Token del formulario (`captcha_token`), o undefined. */
export function captchaToken(fd: FormData): string | undefined {
  const v = fd.get("captcha_token");
  return typeof v === "string" && v.length > 0 && v.length <= 4096 ? v : undefined;
}

/**
 * `{ captchaToken }` para las opciones de Supabase Auth, o el error si el captcha está activo y
 * el formulario no trajo token.
 */
export function captchaOptions(fd: FormData, env: Record<string, string | undefined> = process.env):
  { ok: true; options: { captchaToken?: string } } | { ok: false; error: string } {
  const token = captchaToken(fd);
  if (!token && captchaEnabled(env)) return { ok: false, error: CAPTCHA_MISSING };
  return { ok: true, options: token ? { captchaToken: token } : {} };
}
