import { INLINE_SCRIPT_HASHES } from "@/lib/inline-scripts";

/**
 * Encabezados de seguridad (Sprint 10 · §3, S5). Funciones puras: el proxy las usa en cada
 * request con un nonce nuevo; `security-headers.test.ts` controla la política.
 *
 * - CSP con nonce + 'strict-dynamic': solo corre el código de la app (Next aplica el nonce solo
 *   a sus scripts al ver la CSP en el request; los scripts fijos van por hash).
 * - Estilos con 'unsafe-inline': React escribe `style={…}` y un nonce no cubre atributos; el
 *   riesgo real está en los scripts.
 * - Nadie muestra el sitio en un marco (frame-ancestors 'none' + X-Frame-Options), contra el
 *   clickjacking de «Confirmar transferencia».
 */

export type HostKindName = "root" | "platform" | "site" | "custom" | "invalid";

export type SecurityOptions = {
  nonce: string;
  /** `next dev`: React necesita 'unsafe-eval' para sus mensajes de error. */
  dev: boolean;
  /** El sitio se sirve por http://localhost (sin HSTS ni upgrade-insecure-requests). */
  local: boolean;
  supabaseUrl: string;
  hostKind: HostKindName;
  /** Host del DSN de Sentry (o*.ingest.sentry.io), si el monitoreo está activo. */
  sentryHost?: string | null;
  /** Mercado Pago simulado de los e2e (MP_API_BASE_URL/MP_AUTH_BASE_URL en localhost). */
  extraFormActions?: readonly string[];
};

const TURNSTILE = "https://challenges.cloudflare.com";
const MERCADO_PAGO = [
  "https://www.mercadopago.com.ar",
  "https://*.mercadopago.com.ar",
  "https://www.mercadopago.com",
  "https://*.mercadopago.com",
];

function origin(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

/** Nonce de 128 bits en base64 (uno por request). */
export function makeNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

export function buildCsp(o: SecurityOptions): string {
  const supabase = origin(o.supabaseUrl);
  const hashes = INLINE_SCRIPT_HASHES.map((h) => `'${h}'`);
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${o.nonce}'`, "'strict-dynamic'", ...hashes, TURNSTILE, ...(o.dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", ...(supabase ? [supabase] : [])],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", ...(o.sentryHost ? [`https://${o.sentryHost}`] : []), TURNSTILE],
    "frame-src": [TURNSTILE],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "media-src": ["'self'"],
    "form-action": [
      "'self'",
      ...(supabase ? [supabase] : []),
      "https://accounts.google.com",
      ...MERCADO_PAGO,
      ...(o.extraFormActions ?? []),
    ],
    "frame-ancestors": ["'none'"],
    "base-uri": ["'self'"],
    "object-src": ["'none'"],
  };
  const parts = Object.entries(directives).map(([k, v]) => `${k} ${v.join(" ")}`);
  if (!o.local) parts.push("upgrade-insecure-requests");
  parts.push("report-uri /api/csp");
  return parts.join("; ");
}

/** Todos los encabezados de seguridad de una respuesta HTML. */
export function securityHeaders(o: SecurityOptions): Record<string, string> {
  const h: Record<string, string> = {
    "Content-Security-Policy": buildCsp(o),
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
    "Cross-Origin-Opener-Policy": "same-origin",
  };
  if (!o.local) {
    // En el dominio de NAVA todos los subdominios son HTTPS; en un dominio propio de una barbería
    // no sabemos qué otros subdominios tiene, así que sin includeSubDomains. `preload` se suma
    // meses después del lanzamiento.
    h["Strict-Transport-Security"] = o.hostKind === "custom"
      ? "max-age=63072000"
      : "max-age=63072000; includeSubDomains";
  }
  return h;
}

/** ¿El host es local (http)? */
export function isLocalHost(host: string | null | undefined): boolean {
  return /(^|\.)localhost(:\d+)?$/i.test((host ?? "").trim());
}

/** Host del DSN de Sentry (https://<clave>@o123.ingest.sentry.io/456 → o123.ingest.sentry.io). */
export function sentryHostFromDsn(dsn: string | null | undefined): string | null {
  if (!dsn) return null;
  try {
    const u = new URL(dsn);
    return u.protocol === "https:" && /(^|\.)sentry\.io$/.test(u.hostname) ? u.hostname : null;
  } catch {
    return null;
  }
}

/** Orígenes locales del Mercado Pago simulado de los e2e (solo localhost, como payments/config). */
export function localFormActions(env: Record<string, string | undefined>): string[] {
  return [env.MP_API_BASE_URL, env.MP_AUTH_BASE_URL]
    .map((u) => (u ? origin(u) : null))
    .filter((u): u is string => !!u && /^http:\/\/localhost(:\d+)?$/.test(u));
}
