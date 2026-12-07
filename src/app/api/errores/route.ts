import { NextResponse, type NextRequest } from "next/server";
import { reportClientError } from "@/lib/monitoring";
import { InvalidSignatureCounter } from "@/lib/payments/webhook-guard";
import { clientIpFrom } from "@/lib/auth-throttle-rules";

/**
 * Errores del navegador (Sprint 10 · §8): las páginas de error mandan acá el mensaje y la ruta,
 * y el servidor los reenvía a Sentry ya filtrados. El navegador nunca habla con Sentry.
 * Limitado: 30 reportes por minuto por IP, 2 KB cada uno.
 */
const perIp = new InvalidSignatureCounter(30, 60_000);

export async function POST(request: NextRequest) {
  const ip = clientIpFrom(request.headers, process.env.CLIENT_IP_HEADER);
  if (perIp.blocked(ip)) return new NextResponse(null, { status: 429 });
  perIp.record(ip);
  if (Number(request.headers.get("content-length") ?? "0") > 2_000) return new NextResponse(null, { status: 413 });
  try {
    const body = JSON.parse((await request.text()).slice(0, 2_000)) as { message?: unknown; path?: unknown; digest?: unknown };
    const message = String(body.message ?? "Error").slice(0, 300);
    const path = String(body.path ?? "/").slice(0, 200);
    const digest = typeof body.digest === "string" ? body.digest.slice(0, 40) : undefined;
    await reportClientError(message, { path, digest });
  } catch {
    // Reporte mal formado: se ignora.
  }
  return new NextResponse(null, { status: 204 });
}
