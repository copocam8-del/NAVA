import type { Metadata } from "next";
import Link from "next/link";
import { GlassCard, PageTitle, StatusPill } from "@/components/cleo/ui";
import { formatDayShort } from "@/lib/booking-format";
import { BILLING_LABEL, billingTone, type BillingState } from "@/lib/platform";
import { adminOverview } from "@/lib/platform-data";

export const metadata: Metadata = { title: "Abonos" };

const ORDER: BillingState[] = ["vencido", "por_vencer", "sin_abono", "al_dia"];
const TITLE: Record<BillingState, string> = {
  vencido: "Vencidos", por_vencer: "Por vencer (7 días o menos)", sin_abono: "Sin abono cargado", al_dia: "Al día",
};

/** Abonos de las barberías (Sprint 11 · A5): se cargan a mano desde el detalle de cada barbería. */
export default async function BillingPage() {
  const studios = await adminOverview();
  return (
    <>
      <PageTitle title="Abonos" description="El cobro automático llega más adelante: por ahora se carga a mano en cada barbería." />
      {ORDER.map((state) => {
        const rows = studios.filter((s) => s.billing.state === state);
        if (rows.length === 0) return null;
        return (
          <GlassCard key={state} title={`${TITLE[state]} (${rows.length})`}>
            <ul className="flex flex-col gap-2">
              {rows.map((s) => (
                <li key={s.id}>
                  <Link href={`/estudios/${s.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-[#1d1716]/85 p-3 hover:bg-white/5">
                    <span className="text-foreground">{s.name} <span className="text-sm text-muted-foreground">· {s.plan_name}</span></span>
                    <span className="flex items-center gap-2 text-sm text-muted-foreground">
                      {s.billing.paid_until ? `hasta ${formatDayShort(s.billing.paid_until)}` : s.trial_until ? `prueba hasta ${formatDayShort(s.trial_until)}` : ""}
                      <StatusPill status={billingTone(state, s.status)}>{BILLING_LABEL[state]}</StatusPill>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </GlassCard>
        );
      })}
    </>
  );
}
