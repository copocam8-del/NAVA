import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized, recordOps } from "@/lib/ops";

/**
 * Latido (Sprint 12 · B7): pg_cron lo llama cada 5 minutos. Si entre dos latidos pasan más de 10
 * minutos, el tablero de NAVA Admin lo muestra como una caída (o un despliegue).
 */
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request.headers.get("authorization"))) return NextResponse.json({ ok: false }, { status: 401 });
  const ok = await recordOps("heartbeat", true, { commit: process.env.RENDER_GIT_COMMIT?.slice(0, 12) ?? null });
  return NextResponse.json({ ok }, { status: ok ? 200 : 503 });
}
