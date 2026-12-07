import type { Metadata } from "next";
import { GlassCard, PageTitle } from "@/components/cleo/ui";
import { formatDateTimeLong } from "@/lib/booking-format";
import { AUDIT_LABEL } from "@/lib/platform";
import { adminAuditLog } from "@/lib/platform-data";

export const metadata: Metadata = { title: "Registro" };

function detail(d: Record<string, unknown> | null): string {
  if (!d) return "";
  const keys = ["reason", "plan_key", "plan", "covers_until", "amount_minor", "query", "slug", "status"];
  return keys.filter((k) => d[k] !== undefined && d[k] !== null).map((k) => {
    const v = d[k];
    return k === "amount_minor" ? `$ ${(Number(v) / 100).toLocaleString("es-AR")}` : String(v);
  }).join(" · ");
}

/** Registro de todo lo que hizo NAVA Admin (Sprint 11 · A7): los últimos 200. */
export default async function AuditPage() {
  const rows = await adminAuditLog(200);
  return (
    <>
      <PageTitle title="Registro" description="Todo lo que hizo NAVA Admin: cambios y también qué barberías se miraron y qué se buscó." />
      <GlassCard>
        {rows.length === 0 ? <p className="text-sm text-muted-foreground">Todavía no hay nada.</p> : (
          <ol className="flex flex-col gap-2 text-sm">
            {rows.map((r, i) => (
              <li key={i} className="flex flex-col gap-0.5 border-b border-border pb-2 last:border-0">
                <span className="text-foreground">{AUDIT_LABEL[r.action] ?? r.action}{r.studio ? ` · ${r.studio}` : ""}</span>
                <span className="text-muted-foreground">{formatDateTimeLong(r.at, "America/Argentina/Buenos_Aires")} · {r.actor ?? "—"}{detail(r.detail) ? ` · ${detail(r.detail)}` : ""}</span>
              </li>
            ))}
          </ol>
        )}
      </GlassCard>
    </>
  );
}
