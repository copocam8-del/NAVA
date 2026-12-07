/**
 * Entorno de la app (Sprint 10 · §7, §13). `APP_ENV` es `production` solo en el Web Service de
 * producción en Render; separado de NODE_ENV (que es `production` en cualquier `next start`,
 * también en los e2e).
 */
export type AppEnv = "production" | "development";

export function appEnv(env: Record<string, string | undefined> = process.env): AppEnv {
  return env.APP_ENV === "production" ? "production" : "development";
}

/** ¿Se puede mostrar el pago simulado? Solo con la variable prendida y NUNCA en producción. */
export function simulatedPaymentsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NEXT_PUBLIC_ENABLE_SIMULATED_PAYMENTS === "true" && appEnv(env) !== "production";
}

/**
 * Problemas que impiden arrancar en producción (D13): cualquier cosa de desarrollo prendida.
 * `instrumentation.ts` no deja arrancar la app si la lista no está vacía.
 */
export function productionBlockers(env: Record<string, string | undefined> = process.env): string[] {
  if (appEnv(env) !== "production") return [];
  const out: string[] = [];
  if (env.NEXT_PUBLIC_ENABLE_SIMULATED_PAYMENTS === "true") out.push("NEXT_PUBLIC_ENABLE_SIMULATED_PAYMENTS=true (pago simulado)");
  if (env.MP_API_BASE_URL) out.push("MP_API_BASE_URL (Mercado Pago simulado)");
  if (env.MP_AUTH_BASE_URL) out.push("MP_AUTH_BASE_URL (Mercado Pago simulado)");
  if (env.SEED_PASSWORD) out.push("SEED_PASSWORD (contraseña de las cuentas de prueba)");
  if (/localhost/i.test(env.NEXT_PUBLIC_ROOT_DOMAIN ?? "")) out.push("NEXT_PUBLIC_ROOT_DOMAIN apunta a localhost");
  if (env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.startsWith("1x0000000000")) out.push("NEXT_PUBLIC_TURNSTILE_SITE_KEY es la clave de PRUEBA de Turnstile");
  return out;
}

/** Variables que en producción tienen que estar (aviso en el log y en la ruta de salud). */
export function productionWarnings(env: Record<string, string | undefined> = process.env): string[] {
  if (appEnv(env) !== "production") return [];
  const required = ["SUPABASE_SECRET_KEY", "CRON_SECRET", "NEXT_PUBLIC_TURNSTILE_SITE_KEY", "SENTRY_DSN", "RECEIPT_SIGNING_KEY"];
  return required.filter((k) => !env[k]).map((k) => `Falta ${k}`);
}
