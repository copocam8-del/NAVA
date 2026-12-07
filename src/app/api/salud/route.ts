import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { appEnv, productionWarnings } from "@/lib/app-env";
import { clientIpFrom } from "@/lib/auth-throttle-rules";
import { publicEnv } from "@/lib/env";
import { evaluateHealth, type HealthReport } from "@/lib/health-rules";
import { alertOwner } from "@/lib/monitoring";

/**
 * Ruta de salud (Sprint 10 · §8). La consultan UptimeRobot cada 5 minutos y Render como
 * «health check».
 *   - Sin credenciales: solo { ok } y 200 / 503, sin detalles.
 *   - Con `Authorization: Bearer <CRON_SECRET>`: la lista de problemas y, con
 *     `?diagnostico=ip`, qué IP ve la app (para confirmar CLIENT_IP_HEADER en el primer despliegue).
 */
export const dynamic = "force-dynamic";

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export async function GET(request: NextRequest) {
  const production = appEnv() === "production";
  const problems: string[] = [];
  const key = process.env.SUPABASE_SECRET_KEY;
  if (key) {
    try {
      const db = createClient(publicEnv().NEXT_PUBLIC_SUPABASE_URL, key, { auth: { persistSession: false } });
      const { data, error } = await db.rpc("svc_health");
      if (error || !data) problems.push("La base no responde");
      else problems.push(...evaluateHealth(data as HealthReport, production).problems);
    } catch {
      problems.push("La base no responde");
    }
  } else if (production) {
    problems.push("Falta SUPABASE_SECRET_KEY");
  }
  const ok = problems.length === 0;
  if (!ok && production) await alertOwner("salud", `La ruta de salud encontró problemas: ${problems.join(" · ")}`);

  if (!authorized(request)) {
    return NextResponse.json({ ok }, { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } });
  }
  const body: Record<string, unknown> = { ok, environment: appEnv(), problems, warnings: productionWarnings() };
  if (request.nextUrl.searchParams.get("diagnostico") === "ip") {
    const h = request.headers;
    body.ip = {
      elegida: clientIpFrom(h, process.env.CLIENT_IP_HEADER),
      client_ip_header: process.env.CLIENT_IP_HEADER ?? null,
      "x-forwarded-for": h.get("x-forwarded-for"),
      "x-real-ip": h.get("x-real-ip"),
      "true-client-ip": h.get("true-client-ip"),
      "cf-connecting-ip": h.get("cf-connecting-ip"),
    };
  }
  return NextResponse.json(body, { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}
