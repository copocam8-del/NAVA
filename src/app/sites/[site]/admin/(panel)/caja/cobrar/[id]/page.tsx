import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { GlassCard } from "@/components/cleo/ui";
import { PageHeader } from "@/components/panel/panel-ui";
import { can, requireStaff } from "@/lib/auth";
import { formatDateTimeLong } from "@/lib/booking-format";
import { appointmentCharge, cashStatus } from "@/lib/cash-data";
import { METHOD_LABEL } from "@/lib/cash-labels";
import { formatMoney } from "@/lib/money";
import { safeNext } from "@/lib/validation";
import { ChargeForm, OpenCashForm } from "../../cash-forms";
import { AssignTurnForm } from "@/components/panel/turn-forms";
import { assignmentOptions } from "@/lib/appointments-data";
import { appointmentRewards } from "@/lib/loyalty";

export const metadata: Metadata = { title: "Cobrar" };

const DEPOSIT_HOW: Record<string, string> = {
  ...METHOD_LABEL,
  mercadopago_online: "con Mercado Pago",
  client_credit: "con saldo a favor",
  transferred: "transferida del turno anterior",
};

/** Cobrar el saldo de un turno (K3–K7): la base calcula el saldo; la pantalla solo lo muestra. */
export default async function ChargePage({ params, searchParams }: PageProps<"/sites/[site]/admin/caja/cobrar/[id]">) {
  const { site, id } = await params;
  const q = await searchParams;
  if (!z.uuid().safeParse(id).success) notFound();
  const ctx = await requireStaff(site, `/admin/caja/cobrar/${id}`);
  if (!can(ctx, "cash.manage")) notFound();
  const [data, status] = await Promise.all([appointmentCharge(ctx, id), cashStatus(ctx)]);
  if (!data) notFound();
  const { appointment: a, balance: b } = data;
  const cur = data.currency;
  const fmt = (m: number) => formatMoney(Number(m), cur);
  const next = safeNext(q.next, `/admin/turnos/${id}`);
  const here = `/admin/caja/cobrar/${id}?next=${encodeURIComponent(next)}`;
  // Turno sin profesional (20261201000700): antes de cobrar se elige quién la atendió (comisiones).
  const assign = await assignmentOptions(a.id);
  // Tarjeta de fidelidad (20261202000200): el premio de este turno (sin la migración, nada).
  const reward = (await appointmentRewards(ctx.tenantId, [a.id])).get(a.id);

  return (
    <>
      <Link href={next} className="text-sm text-foreground underline underline-offset-4">← Volver</Link>
      <PageHeader title="Cobrar" description={`${a.client_name} · ${a.service_name} con ${a.professional_name}`} />

      <GlassCard>
        <p className="text-sm text-muted-foreground">{formatDateTimeLong(a.starts_at, ctx.studio.timezone)} · turno {a.code}</p>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Precio acordado</dt>
          <dd className="text-right tabular-nums">{a.price_is_from ? "desde " : ""}{fmt(b.price_minor)}</dd>
          {data.adjustments.map((x, i) => (
            <div key={i} className="contents">
              <dt className="text-muted-foreground">{x.kind === "extra" ? `+ ${x.description}` : `− Descuento: ${x.description}`}</dt>
              <dd className="text-right tabular-nums">{x.kind === "extra" ? "+ " : "− "}{fmt(x.amount_minor)}</dd>
            </div>
          ))}
          {data.adjustments.length > 0 && (
            <>
              <dt className="text-muted-foreground">Precio final</dt>
              <dd className="text-right tabular-nums">{fmt(b.final_minor)}</dd>
            </>
          )}
          {a.deposit_status === "not_required" ? (
            <>
              <dt className="text-muted-foreground">Seña</dt>
              <dd className="text-right">no pide</dd>
            </>
          ) : (
            <>
              <dt className="text-muted-foreground">
                Seña {b.deposit_pending_minor > 0 ? "(pendiente)" : b.deposit_how ? `(${DEPOSIT_HOW[b.deposit_how] ?? b.deposit_how})` : ""}
              </dt>
              <dd className="text-right tabular-nums">{b.deposit_pending_minor > 0 ? fmt(b.deposit_pending_minor) : `− ${fmt(b.deposit_counted_minor)}`}</dd>
            </>
          )}
          {b.collected_minor > 0 && (
            <>
              <dt className="text-muted-foreground">Cobrado antes</dt>
              <dd className="text-right tabular-nums">− {fmt(b.collected_minor)}</dd>
            </>
          )}
          <dt className="font-semibold text-foreground">Saldo</dt>
          <dd className="text-right font-semibold tabular-nums text-foreground">{fmt(b.due_minor)}</dd>
        </dl>
        <p className="text-xs text-muted-foreground">La seña se descuenta una sola vez. Lo acordado en la reserva no cambia: los adicionales y descuentos quedan aparte.</p>
      </GlassCard>

      {reward && (
        <GlassCard title={`Premio: ${reward}`}>
          <p className="text-sm text-foreground">
            Este turno es el premio de la tarjeta de fidelidad de la clienta (no pagó seña). Aplicalo como quieras con
            «− Descuento» o «+ Agregar adicional» y después cobrá lo que quede.
          </p>
        </GlassCard>
      )}

      {!data.chargeable ? (
        <p className="rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm">Este turno no se puede cobrar (está cancelado, vencido o con falta).</p>
      ) : assign ? (
        <GlassCard title="¿Quién la atendió?">
          <p className="text-sm text-muted-foreground">El turno es «Cualquier profesional»: antes de cobrar, elegí quién la atendió.</p>
          <AssignTurnForm id={a.id} options={assign} next={here} />
        </GlassCard>
      ) : status.open?.stale ? (
        <p role="alert" className="rounded-2xl border border-[#8d4d49] bg-status-cancel/70 p-3.5 text-sm text-status-cancel-foreground">
          La caja de un día anterior quedó abierta: hay que cerrarla antes de cobrar. <Link href="/admin/caja" className="underline underline-offset-4">Ir a la caja</Link>
        </p>
      ) : !status.open ? (
        <GlassCard title={status.today_closed ? "La caja de hoy ya se cerró: abrila de nuevo para cobrar" : "Abrí la caja para cobrar"}>
          <OpenCashForm suggestedMinor={status.suggested_opening_minor} hasPrevious={Boolean(status.last_closed)} next={here} />
        </GlassCard>
      ) : (
        <GlassCard title={b.due_minor > 0 ? "¿Cómo paga?" : "El turno no debe nada"}>
          <ChargeForm id={a.id} dueMinor={Number(b.due_minor)} depositPendingMinor={Number(b.deposit_pending_minor)}
            creditAvailableMinor={Number(data.credit_available_minor)} canDiscount={data.can_discount} currency={cur} next={next} />
        </GlassCard>
      )}
    </>
  );
}
