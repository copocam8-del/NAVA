import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GlassCard } from "@/components/cleo/ui";
import { PageHeader } from "@/components/panel/panel-ui";
import { can, requireStaff } from "@/lib/auth";
import { formatDayShort } from "@/lib/booking-format";
import { cashStatus } from "@/lib/cash-data";
import { formatMoney } from "@/lib/money";
import { CloseCashForm } from "../cash-forms";

export const metadata: Metadata = { title: "Cerrar la caja" };

/** Cierre por medio de pago (K10–K13). El efectivo se cuenta a ciegas. */
export default async function CloseCashPage({ params }: PageProps<"/sites/[site]/admin/caja/cerrar">) {
  const { site } = await params;
  const ctx = await requireStaff(site, "/admin/caja/cerrar");
  if (!can(ctx, "cash.close")) notFound();
  const status = await cashStatus(ctx);

  return (
    <>
      <Link href="/admin/caja" className="text-sm text-foreground underline underline-offset-4">← Caja</Link>
      <PageHeader title="Cerrar la caja" description={status.open ? `Caja del ${formatDayShort(status.open.business_date)}` : undefined} />
      {status.open ? (
        <>
          <GlassCard>
            <CloseCashForm expected={status.expected ?? []} currency={status.currency} />
          </GlassCard>
          {Number(status.transfers_today_minor) !== 0 && (
            <p className="rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm text-foreground">
              Señas y ventas por transferencia confirmadas hoy: {formatMoney(Number(status.transfers_today_minor), status.currency)}. No son de la
              caja del día (no se cuentan acá): al comparar la transferencia con tu banco, sumalas.
            </p>
          )}
          {Number(status.online_today_minor) !== 0 && (
            <p className="rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm text-foreground">
              Entró online por Mercado Pago hoy: {formatMoney(Number(status.online_today_minor), status.currency)} (ya verificado, no se cuenta).
            </p>
          )}
        </>
      ) : (
        <p className="rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm">No hay una caja abierta.</p>
      )}
    </>
  );
}
