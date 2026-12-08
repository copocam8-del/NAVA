import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { GlassCard, StatusPill } from "@/components/cleo/ui";
import { EmptyState, PageHeader } from "@/components/panel/panel-ui";
import { buttonVariants } from "@/components/ui/button";
import { can, requireStaff } from "@/lib/auth";
import { formatDateTimeLong, formatDayShort, formatTime } from "@/lib/booking-format";
import { listMovements, sessionDetail } from "@/lib/cash-data";
import { differenceText, METHOD_LABEL, movementTitle } from "@/lib/cash-labels";
import { formatMoney } from "@/lib/money";
import { AdjustForm } from "../../cash-forms";
import { MovementList } from "../../movement-list";

export const metadata: Metadata = { title: "Cierre de caja" };

/** Una caja: la foto del cierre (no cambia), sus movimientos y los ajustes posteriores (K14). */
export default async function SessionPage({ params, searchParams }: PageProps<"/sites/[site]/admin/caja/cierres/[id]">) {
  const { site, id } = await params;
  const q = await searchParams;
  if (!z.uuid().safeParse(id).success) notFound();
  const ctx = await requireStaff(site, `/admin/caja/cierres/${id}`);
  if (!can(ctx, "cash.read")) notFound();
  const s = await sessionDetail(ctx, id);
  if (!s) notFound();
  const tz = ctx.studio.timezone;
  const movements = await listMovements(ctx, { session: s.id, limit: 1000 });
  const fmt = (m: number) => formatMoney(Number(m), s.currency);
  const total = s.counts.reduce((a, c) => a + Number(c.difference_minor), 0);

  return (
    <>
      {can(ctx, "reports.read")
        ? <Link href="/admin/caja/cierres" className="text-sm text-foreground underline underline-offset-4">← Cierres</Link>
        : <Link href="/admin/caja" className="text-sm text-foreground underline underline-offset-4">← Caja</Link>}
      <PageHeader title={`Caja del ${formatDayShort(s.business_date)}`}
        description={s.status === "closed" ? `Cerró ${s.closed_by_name} el ${formatDateTimeLong(s.closed_at!, tz)}` : "Abierta"} />
      {q.ok === "1" && <p role="status" className="rounded-2xl border border-border bg-[#1a1817]/85 p-3.5 text-sm text-foreground">Caja cerrada. Este cierre ya no se puede editar.</p>}

      <GlassCard title="Apertura">
        <p className="text-sm">
          Abrió {s.opened_by_name} a las {formatTime(s.opened_at, tz)} con {fmt(s.opening_cash_minor)} en efectivo
          {s.expected_opening_minor != null && Number(s.expected_opening_minor) !== Number(s.opening_cash_minor)
            ? ` (en el cierre anterior habían quedado ${fmt(s.expected_opening_minor)}: «${s.opening_note}»)` : ""}.
        </p>
      </GlassCard>

      {s.status === "closed" && (
        <GlassCard title="Cierre por medio de pago">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[26rem] text-left text-sm">
              <thead className="text-muted-foreground">
                <tr><th className="py-1.5 font-normal">Medio</th><th className="py-1.5 text-right font-normal">Esperado</th><th className="py-1.5 text-right font-normal">Contado</th><th className="py-1.5 text-right font-normal">Diferencia</th></tr>
              </thead>
              <tbody>
                {s.counts.map((c) => (
                  <tr key={c.method} className="border-t border-border">
                    <td className="py-2">{METHOD_LABEL[c.method]}{c.blind ? " (a ciegas)" : ""}</td>
                    <td className="py-2 text-right tabular-nums">{fmt(c.expected_minor)}</td>
                    <td className="py-2 text-right tabular-nums">{fmt(c.counted_minor)}</td>
                    <td className="py-2 text-right">
                      {Number(c.difference_minor) === 0 ? <span className="text-muted-foreground">Coincide</span>
                        : <StatusPill status="cancel">{differenceText(Number(c.difference_minor), fmt)}</StatusPill>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Efectivo retirado</dt><dd className="text-right tabular-nums">{fmt(s.cash_withdrawn_minor ?? 0)}</dd>
            <dt className="text-muted-foreground">Quedó para el día siguiente</dt><dd className="text-right tabular-nums">{fmt(s.cash_left_minor ?? 0)}</dd>
            {total !== 0 && (<><dt className="text-muted-foreground">Diferencia total</dt><dd className="text-right">{differenceText(total, fmt)}</dd></>)}
          </dl>
          {s.closing_note && <p className="text-sm">Nota: «{s.closing_note}»</p>}
        </GlassCard>
      )}

      <section aria-labelledby="ajustes" className="flex flex-col gap-2">
        <h2 id="ajustes" className="font-semibold text-foreground">Ajustes posteriores</h2>
        {s.later.length === 0 ? (
          <EmptyState>Sin ajustes. El cierre quedó tal cual se hizo.</EmptyState>
        ) : (
          <ul className="flex flex-col divide-y divide-border glass rounded-[1.1rem]">
            {s.later.map((l) => (
              <li key={l.id}>
                <Link href={`/admin/caja/movimientos/${l.id}`} className="flex justify-between gap-3 p-3.5 text-sm hover:bg-[#201f1d]/60">
                  <span className="flex flex-col">
                    <span className="font-medium">{movementTitle(l)} · {METHOD_LABEL[l.method]}</span>
                    <span className="text-muted-foreground">En la caja del {formatDayShort(l.session_date)} · {l.by}{l.reason ? ` · «${l.reason}»` : ""}</span>
                  </span>
                  <span className="tabular-nums">{Number(l.amount_minor) < 0 ? "− " : "+ "}{fmt(Math.abs(Number(l.amount_minor)))}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {s.status === "closed" && can(ctx, "cash.close") && (
          <details className="glass rounded-[1.1rem] p-5">
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Ajustar este cierre</summary>
            <div className="mt-3"><AdjustForm id={s.id} /></div>
          </details>
        )}
      </section>

      <section aria-labelledby="mov" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="mov" className="font-semibold text-foreground">Movimientos de esta caja</h2>
          {can(ctx, "reports.read") && (
            <a href={`/admin/caja/movimientos/csv?desde=${s.business_date}&hasta=${s.business_date}`} className={buttonVariants({ variant: "outline", className: "h-11 gap-2" })}>
              <Download aria-hidden className="size-4" /> CSV del día
            </a>
          )}
        </div>
        {movements.length > 0 ? <MovementList rows={movements} timezone={tz} /> : <EmptyState>Sin movimientos.</EmptyState>}
      </section>
    </>
  );
}
