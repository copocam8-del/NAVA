import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/env";
import { alertOwner, reportError } from "@/lib/monitoring";
import { type EmailJob, renderEmail } from "@/lib/emails/templates";

/**
 * Envío de los emails automáticos con Resend (Sprint 10 · §10, D10). Listo para activar: sin
 * `RESEND_API_KEY` y `EMAIL_FROM` no se toma nada de la bandeja (y lo viejo vence a las 6 h).
 * `RESEND_API_BASE_URL` solo puede apuntar a localhost (Resend simulado de los e2e).
 */
export type EmailConfig = { apiKey: string; from: string; apiBase: string };

export function emailConfig(env: Record<string, string | undefined> = process.env): EmailConfig | null {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.EMAIL_FROM?.trim();
  if (!apiKey || !from) return null;
  const base = env.RESEND_API_BASE_URL?.trim();
  const apiBase = base && /^http:\/\/localhost(:\d+)?\/?$/.test(base) ? base.replace(/\/$/, "") : "https://api.resend.com";
  return { apiKey, from, apiBase };
}

async function sendOne(
  cfg: EmailConfig, id: string,
  msg: { to: string; subject: string; html: string; text: string; replyTo: string | null; headers?: Record<string, string> },
) {
  const res = await fetch(`${cfg.apiBase}/emails`, {
    method: "POST",
    headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json", "idempotency-key": `cleo-${id}` },
    body: JSON.stringify({
      from: cfg.from, to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text,
      ...(msg.replyTo ? { reply_to: msg.replyTo } : {}),
      ...(msg.headers ? { headers: msg.headers } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
  if (!res.ok) return { ok: false as const, error: `Resend ${res.status}: ${String(body.name ?? body.message ?? "error").slice(0, 120)}` };
  return { ok: true as const, id: body.id ?? null };
}

/** Toma lo que hay que mandar, lo manda y anota el resultado. La llama /api/interno/emails. */
export async function runEmailTask(limit = 20): Promise<{ enabled: boolean; sent: number; failed: number }> {
  const cfg = emailConfig();
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!cfg || !key) return { enabled: false, sent: 0, failed: 0 };
  const db = createClient(publicEnv().NEXT_PUBLIC_SUPABASE_URL, key, { auth: { persistSession: false } });
  const { data, error } = await db.rpc("svc_email_claim", { p_limit: limit });
  if (error) {
    reportError("Emails: svc_email_claim", error.code);
    return { enabled: true, sent: 0, failed: 0 };
  }
  let sent = 0, failed = 0;
  for (const job of (data ?? []) as EmailJob[]) {
    let result: { ok: true; id: string | null } | { ok: false; error: string };
    try {
      const msg = renderEmail(job, publicEnv().NEXT_PUBLIC_ROOT_DOMAIN);
      result = await sendOne(cfg, job.id, { to: job.to, ...msg });
    } catch (e) {
      result = { ok: false, error: e instanceof Error ? e.message.slice(0, 120) : "error" };
    }
    if (result.ok) sent++; else failed++;
    await db.rpc("svc_email_result", {
      p_id: job.id, p_ok: result.ok, p_error: result.ok ? null : result.error, p_provider_id: result.ok ? result.id : null,
    });
  }
  if (failed > 0) await alertOwner("emails", `No pudimos mandar ${failed} email(s) automáticos. Se reintenta solo; si sigue, revisá Resend.`);
  return { enabled: true, sent, failed };
}
