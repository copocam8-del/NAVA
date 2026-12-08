import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StatusPill } from "@/components/cleo/ui";
import { EmptyState, PageHeader } from "@/components/panel/panel-ui";
import { can, requireStaff } from "@/lib/auth";
import { formatDayShort } from "@/lib/booking-format";
import { cashPeriod, sessionsList } from "@/lib/cash-data";
import { differenceText } from "@/lib/cash-labels";
import { formatMoney } from "@/lib/money";
import { CashTabs } from "../cash-tabs";
import { PeriodNav } from "../period-nav";

export const metadata: Metadata = { title: "Cierres de caja" };

/** Historial de cajas: quién abrió y cerró, diferencia y ajustes posteriores (K12, K14). */
export default async function SessionsPage({ params, searchParams }: PageProps<"/sites/[site]/admin/caja/cierres">) {
  const { site } = await params;
  const q = await searchParams;
  const ctx = await requireStaff(site, "/admin/caja/cierres");
  if (!can(ctx, "cash.read") || !can(ctx, "reports.read")) notFound();
  const period = cashPeriod(q, ctx.studio.timezone, "30");
  const rows = await sessionsList(ctx, period.desde, period.hasta);
  const cur = ctx.studio.currency;
  const fmt = (m: number) => formatMoney(Number(m), cur);

  return (
    <>
      <PageHeader title="Cierres" description="Cada caja queda como se cerró; las correcciones aparecen como ajustes posteriores." />
      <CashTabs ctx={ctx} active="cierres" />
      <PeriodNav base="/admin/caja/cierres" active={period.key} desde={period.desde} hasta={period.hasta} allowRange />
      {rows.length === 0 ? (
        <EmptyState>No hay cajas en este período.</EmptyState>
      ) : (
        <ul className="flex flex-col divide-y divide-border glass rounded-[1.1rem]">
          {rows.map((s) => (
            <li key={s.id}>
              <Link href={`/admin/caja/cierres/${s.id}`} className="flex flex-wrap items-center justify-between gap-3 p-3.5 hover:bg-[#201f1d]/60">
                <span className="flex flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                    {formatDayShort(s.business_date)}
                    {s.status === "open" ? <StatusPill status="ok">Abierta</StatusPill> : <StatusPill status="neutral">Cerrada</StatusPill>}
                    {s.status === "closed" && Number(s.difference_minor) !== 0 && <StatusPill status="cancel">Con diferencia</StatusPill>}
                    {Number(s.adjustments_count) > 0 && <StatusPill status="pending">{s.adjustments_count === 1 ? "1 ajuste" : `${s.adjustments_count} ajustes`}</StatusPill>}
                  </span>
                  <span className="text-sm text-foreground/85">
                    Abrió {s.opened_by_name}{s.closed_by_name ? ` · cerró ${s.closed_by_name}` : ""}
                  </span>
                </span>
                {s.status === "closed" && (
                  <span className="flex flex-col items-end text-sm">
                    <span className="tabular-nums text-foreground">Contado {fmt(s.cash_counted_minor ?? 0)} · retirado {fmt(s.cash_withdrawn_minor ?? 0)}</span>
                    <span className="text-muted-foreground">{differenceText(Number(s.difference_minor), fmt)}</span>
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
