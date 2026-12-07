import "server-only";
import { randomUUID } from "node:crypto";
import { appEnv } from "@/lib/app-env";
import { scrubPersonalData, parseDsn, shouldAlert } from "@/lib/monitoring-rules";
import { recordOps } from "@/lib/ops";

/**
 * Monitoreo (Sprint 10 · §8, D6). Punto único para reportar problemas del servidor.
 *
 * - **Sentry** (si hay `SENTRY_DSN`): los errores se mandan por su API (sin SDK), ya filtrados:
 *   sin emails, teléfonos, tokens ni cuerpos de formularios (S20). Los del navegador llegan por
 *   /api/errores (el navegador nunca habla directo con Sentry).
 * - **Telegram** (si hay `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID`): avisos urgentes, como mucho
 *   uno por hora por tipo.
 * Sin esas variables todo queda en el log de Render, como hasta ahora.
 */

const env = () => process.env;

async function sendToSentry(level: "error" | "warning", message: string, extra: Record<string, unknown> = {}, exception?: { type: string; value: string; stack?: string }) {
  const dsn = parseDsn(env().SENTRY_DSN);
  if (!dsn) return;
  const eventId = randomUUID().replace(/-/g, "");
  const event = {
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: "node",
    level,
    environment: appEnv(),
    release: env().RENDER_GIT_COMMIT?.slice(0, 12),
    message: { formatted: scrubPersonalData(message) },
    ...(exception ? { exception: { values: [{ type: exception.type, value: scrubPersonalData(exception.value) }] } } : {}),
    extra: Object.fromEntries(Object.entries({ ...extra, stack: exception?.stack }).filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, scrubPersonalData(String(v)).slice(0, 4000)])),
  };
  const body = `${JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() })}\n${JSON.stringify({ type: "event" })}\n${JSON.stringify(event)}`;
  try {
    await fetch(dsn.envelopeUrl, {
      method: "POST",
      headers: { "content-type": "application/x-sentry-envelope", "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${dsn.publicKey}, sentry_client=cleo/1.0` },
      body,
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // El monitoreo nunca rompe la app.
  }
}

const lastAlert = new Map<string, number>();

/** Aviso urgente a la dueña de Cleo por Telegram (como mucho uno por hora por `key`). */
export async function alertOwner(key: string, message: string): Promise<void> {
  console.error(`AVISO [${key}]`, message);
  if (!shouldAlert(lastAlert, key, Date.now())) return;
  const token = env().TELEGRAM_BOT_TOKEN;
  const chat = env().TELEGRAM_CHAT_ID;
  if (!token || !chat) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text: `⚠️ Cleo (${appEnv()}): ${scrubPersonalData(message)}`, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Sin Telegram, queda en el log.
  }
}

/** Error del servidor que alguien tiene que mirar. `detail` va sin datos personales (códigos, pasos). */
export function reportError(what: string, detail?: string | null): void {
  console.error(what, detail ?? "");
  void sendToSentry("error", what, { detail: detail ?? undefined });
  // Sprint 12 · B7: también en el tablero de Cleo Admin (agrupado por «qué», ya filtrado).
  void recordOps("error", true, { what: scrubPersonalData(what).slice(0, 120), detail: detail ? scrubPersonalData(detail).slice(0, 200) : null });
}

/** Error no atrapado en una página, acción o ruta (instrumentation.onRequestError). */
export async function reportRequestError(err: unknown, ctx: { path: string; method: string; routeType: string }): Promise<void> {
  const e = err instanceof Error ? err : new Error(String(err));
  const digest = (err as { digest?: string })?.digest;
  // NEXT_REDIRECT / NEXT_NOT_FOUND no son errores.
  if (digest?.startsWith("NEXT_")) return;
  await sendToSentry("error", e.message || e.name, { path: ctx.path.split("?")[0], method: ctx.method, routeType: ctx.routeType, digest },
    { type: e.name, value: e.message, stack: e.stack });
  await recordOps("error", true, { what: `Error en ${ctx.routeType}: ${scrubPersonalData(e.message || e.name).slice(0, 100)}`, path: ctx.path.split("?")[0].slice(0, 120) });
}

/** Error que reportó el navegador (/api/errores). */
export async function reportClientError(message: string, info: { path: string; digest?: string }): Promise<void> {
  await sendToSentry("error", `Navegador: ${message}`, { path: info.path.split("?")[0], digest: info.digest });
  await recordOps("error", true, { what: `Navegador: ${scrubPersonalData(message).slice(0, 100)}`, path: info.path.split("?")[0].slice(0, 120) });
}

/** Violación de la CSP: directiva y origen bloqueado (sin datos de la persona). */
export function reportCspViolation(directive: string, blocked: string): void {
  console.warn("CSP bloqueó", directive, blocked);
  void sendToSentry("warning", `CSP bloqueó ${directive}`, { blocked });
}

/** Al arrancar: deja en el log qué partes del monitoreo están activas. */
export async function initMonitoring(): Promise<void> {
  const parts = [parseDsn(env().SENTRY_DSN) ? "Sentry" : null, env().TELEGRAM_BOT_TOKEN && env().TELEGRAM_CHAT_ID ? "Telegram" : null].filter(Boolean);
  console.log(`Monitoreo: ${parts.length ? parts.join(" + ") : "solo log (sin SENTRY_DSN ni Telegram)"}`);
}
