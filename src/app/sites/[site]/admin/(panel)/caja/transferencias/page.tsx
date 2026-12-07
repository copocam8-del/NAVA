import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GlassCard } from "@/components/cleo/ui";
import { EmptyState, PageHeader } from "@/components/panel/panel-ui";
import { can, requireStaff } from "@/lib/auth";
import { listTransfers } from "@/lib/transfer-data";
import { CashTabs } from "../cash-tabs";
import { TransferList } from "./transfer-list";

export const metadata: Metadata = { title: "Transferencias" };

const OK: Record<string, string> = {
  confirmada: "Listo: confirmaste la transferencia y quedó registrada en la caja.",
  pedido: "Listo: le pedimos a la clienta otro comprobante.",
  rechazada: "Listo: rechazaste la transferencia y se liberó el horario o el stock.",
  devuelta: "Listo: la devolución quedó registrada en la caja.",
};

/**
 * Transferencias (T11): por verificar (urgentes primero), esperando otro comprobante,
 * devoluciones pendientes y las decididas de los últimos 30 días.
 */
export default async function TransfersPage({ params, searchParams }: PageProps<"/sites/[site]/admin/caja/transferencias">) {
  const { site } = await params;
  const q = await searchParams;
  const ctx = await requireStaff(site, "/admin/caja/transferencias");
  if (!can(ctx, "cash.read") && !can(ctx, "payments.verify")) notFound();
  const tz = ctx.studio.timezone;
  const [pending, refunds, decided] = await Promise.all([
    listTransfers(ctx, "pending"), listTransfers(ctx, "refunds"), listTransfers(ctx, "decided"),
  ]);
  const verifying = pending.filter((r) => r.status === "verifying");
  const awaiting = pending.filter((r) => r.status === "awaiting_receipt");
  const ok = typeof q.ok === "string" ? OK[q.ok] : null;

  return (
    <>
      <PageHeader title="Caja" description="Lo que entra y sale del estudio, día por día." />
      <CashTabs ctx={ctx} active="transferencias" />
      {ok && <p role="status" className="rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm text-foreground">{ok}</p>}

      <p className="rounded-2xl border border-[#d4b59d] bg-status-pending/15 p-3.5 text-sm text-foreground">
        Antes de confirmar, entrá a tu banco y fijate que la plata esté acreditada. El comprobante solo no alcanza: hay comprobantes falsos
        que se ven iguales a los reales.
        {!can(ctx, "payments.verify") && " Confirmar o rechazar lo hacen la dueña o la encargada."}
      </p>

      <GlassCard title={`Por verificar${verifying.length ? ` (${verifying.length})` : ""}`}>
        {verifying.length > 0 ? <TransferList rows={verifying} timezone={tz} /> : <EmptyState>No hay transferencias para verificar.</EmptyState>}
      </GlassCard>

      {awaiting.length > 0 && (
        <GlassCard title="Esperando otro comprobante">
          <TransferList rows={awaiting} timezone={tz} />
        </GlassCard>
      )}

      {refunds.length > 0 && (
        <GlassCard title="Devoluciones pendientes">
          <p className="text-sm text-muted-foreground">
            La transferencia no se devuelve sola: transferile a la clienta desde tu banco (pedile su alias o CBU) y marcala hecha.
          </p>
          <TransferList rows={refunds} timezone={tz} show="refund" />
        </GlassCard>
      )}

      <GlassCard title="Decididas (últimos 30 días)">
        {decided.length > 0 ? <TransferList rows={decided} timezone={tz} show="decided" /> : <EmptyState>Todavía no hay.</EmptyState>}
      </GlassCard>
    </>
  );
}
