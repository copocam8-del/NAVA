import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { runEmailTask } from "@/lib/emails/send";
import { reportError } from "@/lib/monitoring";

/**
 * Emails automáticos (Sprint 10 · §10): pg_cron la llama cada 5 minutos si hay algo pendiente.
 * Protegida con CRON_SECRET (Authorization: Bearer …), igual que la revisión de pagos.
 */
export const maxDuration = 60;

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ ok: false }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await runEmailTask()) });
  } catch (e) {
    reportError("Tarea de emails", e instanceof Error ? e.message.slice(0, 80) : "error");
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
