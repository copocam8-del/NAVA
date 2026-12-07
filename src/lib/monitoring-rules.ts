/**
 * Reglas puras del monitoreo (Sprint 10 · §8): filtro de datos personales (S20), DSN de Sentry y
 * tope de avisos.
 */

/** Borra emails, teléfonos, tokens y claves de un texto antes de mandarlo afuera. */
export function scrubPersonalData(text: string): string {
  return String(text)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[jwt]")
    .replace(/\b(sb_secret|sb_publishable|APP_USR|TEST|re|ghp|GOCSPX)[-_][A-Za-z0-9_-]{8,}/g, "[clave]")
    .replace(/\bbot\d{6,}:[A-Za-z0-9_-]{20,}/g, "bot[clave]")
    .replace(/(token|password|secret|clave|contraseña|authorization)(["'\s:=]+)[^\s"',;&]+/gi, "$1$2[oculto]")
    .replace(/\b\d{22}\b/g, "[cbu]")
    .replace(/(\+?\d[\d\s-]{7,}\d)/g, (m) =>
      /^\d{4}-\d{2}-\d{2}$/.test(m.trim()) || m.replace(/\D/g, "").length < 8 ? m : "[teléfono]");
}

export type Dsn = { publicKey: string; envelopeUrl: string };

/** https://<clave>@o123.ingest.sentry.io/456 → URL del envelope y clave pública. */
export function parseDsn(dsn: string | null | undefined): Dsn | null {
  if (!dsn) return null;
  try {
    const u = new URL(dsn);
    const project = u.pathname.replace(/^\/+|\/+$/g, "");
    if (u.protocol !== "https:" || !u.username || !/^\d+$/.test(project) || !/(^|\.)sentry\.io$/.test(u.hostname)) return null;
    return { publicKey: u.username, envelopeUrl: `https://${u.hostname}/api/${project}/envelope/` };
  } catch {
    return null;
  }
}

/** ¿Mandar este aviso? Como mucho uno por hora por clave (lo anota si sí). */
export function shouldAlert(last: Map<string, number>, key: string, now: number, everyMs = 3_600_000): boolean {
  const prev = last.get(key);
  if (prev !== undefined && now - prev < everyMs) return false;
  if (last.size > 500) last.clear();
  last.set(key, now);
  return true;
}
