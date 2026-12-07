import { NextResponse, type NextRequest } from "next/server";
import { alertOwner } from "@/lib/monitoring";
import { cronAuthorized, recordOps } from "@/lib/ops";

/**
 * Resultado del backup diario (Sprint 12 · B7): lo manda el workflow de GitHub al terminar.
 * Cuerpo: { ok: boolean, step?: string, run_url?: string, size?: string }.
 */
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request.headers.get("authorization"))) return NextResponse.json({ ok: false }, { status: 401 });
  let body: { ok?: unknown; step?: unknown; run_url?: unknown; size?: unknown } = {};
  try {
    body = JSON.parse((await request.text()).slice(0, 2000));
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const ok = body.ok === true;
  const runUrl = typeof body.run_url === "string" && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/.test(body.run_url) ? body.run_url : null;
  const data = {
    step: typeof body.step === "string" ? body.step.slice(0, 80) : null,
    run_url: runUrl,
    size: typeof body.size === "string" ? body.size.slice(0, 20) : null,
  };
  const saved = await recordOps("backup", ok, data);
  if (!ok) await alertOwner("backup", `El backup diario falló${data.step ? ` en «${data.step}»` : ""}.`);
  return NextResponse.json({ ok: saved }, { status: saved ? 200 : 503 });
}
