import { NextResponse, type NextRequest } from "next/server";
import { reportCspViolation } from "@/lib/monitoring";

/**
 * Reportes de violaciones de la CSP (Sprint 10 · §3). El navegador los manda solo
 * (`report-uri /api/csp`). Se anota lo mínimo (qué directiva y qué origen se bloqueó, sin la
 * URL completa de la página ni datos de la persona) y se reenvía al monitoreo si está activo.
 */
export async function POST(request: NextRequest) {
  const len = Number(request.headers.get("content-length") ?? "0");
  if (len > 16_000) return new NextResponse(null, { status: 413 });
  const raw = (await request.text()).slice(0, 16_000);
  try {
    const body = JSON.parse(raw) as { "csp-report"?: Record<string, unknown> } | Array<{ body?: Record<string, unknown> }>;
    const reports = Array.isArray(body) ? body.map((r) => r.body ?? {}) : [body["csp-report"] ?? {}];
    for (const r of reports.slice(0, 10)) {
      const directive = String(r["effective-directive"] ?? r["effectiveDirective"] ?? r["violated-directive"] ?? "?").slice(0, 60);
      const blocked = String(r["blocked-uri"] ?? r["blockedURL"] ?? "?");
      reportCspViolation(directive, blocked.startsWith("http") ? new URL(blocked).origin : blocked.slice(0, 40));
    }
  } catch {
    // Reporte mal formado: se ignora.
  }
  return new NextResponse(null, { status: 204 });
}
