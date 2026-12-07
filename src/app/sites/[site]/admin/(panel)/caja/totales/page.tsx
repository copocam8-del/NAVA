import { ArrowDownLeft, ArrowUpRight, Download, Receipt, Scale } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GlassCard, StatCard } from "@/components/cleo/ui";
import { EmptyState, PageHeader } from "@/components/panel/panel-ui";
import { buttonVariants } from "@/components/ui/button";
import { can, requireStaff } from "@/lib/auth";
import { addDays, formatDayShort, formatTime, ymdIn } from "@/lib/booking-format";
import { cashPeriod, cashSummary, pendingBalances } from "@/lib/cash-data";
import { GROUP_LABEL, GROUPS, METHOD_LABEL } from "@/lib/cash-labels";
import { formatMoney } from "@/lib/money";
import { SalesChart } from "../../productos/vendidos/sales-chart";
import { CashTabs } from "../cash-tabs";
import { PeriodNav } from "../period-nav";

export const metadata: Metadata = { title: "Totales de caja" };

const dayLabel = (ymd: string) => `${Number(ymd.slice(8, 10))}/${Number(ymd.slice(5, 7))}`;

/**
 * Totales por día y por período (K15, K19, K21). Todo sale de la base; sin "% vs.
 * período anterior" (D5). La curva aparece con datos en dos días o más.
 */
export default async function CashTotalsPage({ params, searchParams }: PageProps<"/sites/[site]/admin/caja/totales">) {
  const { site } = await params;
  const q = await searchParams;
  const ctx = await requireStaff(site, "/admin/caja/totales");
  if (!can(ctx, "cash.read") || !can(ctx, "reports.read")) notFound();
  const tz = ctx.studio.timezone;
  const period = cashPeriod(q, tz, "30");
  const [s, pending] = await Promise.all([cashSummary(ctx, period.desde, period.hasta), pendingBalances(ctx, addDays(period.hasta, -365), period.today)]);
  const cur = s.currency;
  const fmt = (m: number) => formatMoney(Number(m), cur);
  const dayCount = Math.round((Date.parse(period.hasta) - Date.parse(period.desde)) / 86_400_000) + 1;
  const byDay = new Map(s.by_day.map((d) => [d.date, d]));
  const days = Array.from({ length: dayCount }, (_, i) => {
    const d = addDays(period.desde, i);
    return { day: d, label: dayLabel(d), total: Number(byDay.get(d)?.in_minor ?? 0) };
  });
  const groups = new Map(s.by_group.map((g) => [g.grp, g]));
  const catMax = Math.max(...s.expenses_by_category.map((c) => Number(c.total_minor)), 1);
  const pendingDone = pending.filter((p) => new Date(p.starts_at).getTime() < new Date().getTime());
  const pendingTotal = pendingDone.reduce((a, p) => a + Number(p.due_minor), 0);
  const csvQs = new URLSearchParams(period.key === "rango" ? { desde: period.desde, hasta: period.hasta } : { p: period.key }).toString();
  const empty = Number(s.in_minor) === 0 && Number(s.out_minor) === 0 && Number(s.credit_used_minor) === 0;

  return (
    <>
      <PageHeader title="Totales" description={period.desde === period.hasta ? formatDayShort(period.desde) : `Del ${formatDayShort(period.desde)} al ${formatDayShort(period.hasta)}`} />
      <CashTabs ctx={ctx} active="totales" />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PeriodNav base="/admin/caja/totales" active={period.key} desde={period.desde} hasta={period.hasta} allowRange />
        <div className="flex flex-wrap gap-2">
          <a href={`/admin/caja/totales/csv?${csvQs}`} className={buttonVariants({ variant: "outline", className: "h-11 gap-2" })}><Download aria-hidden className="size-4" /> CSV por día</a>
          <a href={`/admin/caja/movimientos/csv?${csvQs}`} className={buttonVariants({ variant: "outline", className: "h-11 gap-2" })}><Download aria-hidden className="size-4" /> CSV de movimientos</a>
        </div>
      </div>

      {empty ? (
        <EmptyState>No hubo movimientos en este período.</EmptyState>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard icon={ArrowDownLeft} value={fmt(s.in_minor)} label="Entró" hint={Number(s.fees_minor) > 0 ? `Comisiones de Mercado Pago: ${fmt(s.fees_minor)}` : undefined} />
            <StatCard icon={ArrowUpRight} value={fmt(s.out_minor)} label="Salió" hint="Gastos, retiros y devoluciones" />
            <StatCard icon={Receipt} value={fmt(s.expenses_minor)} label="Gastos" />
            <StatCard icon={Scale} value={fmt(s.result_minor)} label="Resultado" hint="Lo que entró menos gastos y devoluciones (los retiros no restan)" />
          </div>

          <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
            <GlassCard title="Entró por día">
              {s.by_day.length >= 2
                ? <SalesChart days={days} currency={cur} />
                : <p className="text-sm text-muted-foreground">La curva aparece cuando haya movimientos en al menos dos días distintos.</p>}
            </GlassCard>
            <GlassCard title="Por medio de pago">
              <table className="w-full text-left text-sm">
                <thead className="text-muted-foreground"><tr><th className="py-1.5 font-normal">Medio</th><th className="py-1.5 text-right font-normal">Entró</th><th className="py-1.5 text-right font-normal">Salió</th></tr></thead>
                <tbody>
                  {s.by_method.map((m) => (
                    <tr key={m.method} className="border-t border-border">
                      <td className="py-2">{METHOD_LABEL[m.method] ?? m.method}</td>
                      <td className="py-2 text-right tabular-nums">{fmt(m.in_minor)}</td>
                      <td className="py-2 text-right tabular-nums">{fmt(m.out_minor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </GlassCard>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <GlassCard title="Por tipo">
              <ul className="flex flex-col divide-y divide-border text-sm">
                {GROUPS.filter((g) => groups.has(g)).map((g) => (
                  <li key={g} className="flex justify-between gap-3 py-2">
                    <Link href={`/admin/caja/movimientos?${csvQs}&g=${g}`} className="underline-offset-4 hover:underline">
                      {GROUP_LABEL[g]} <span className="text-muted-foreground">({groups.get(g)!.count})</span>
                    </Link>
                    <span className={`tabular-nums ${g === "client_credit" ? "text-muted-foreground" : ""}`}>{fmt(groups.get(g)!.total_minor)}</span>
                  </li>
                ))}
              </ul>
              {Number(s.credit_used_minor) !== 0 && <p className="text-xs text-muted-foreground">El saldo a favor usado no suma a lo que entró: esa plata ya había entrado con la seña.</p>}
            </GlassCard>
            <GlassCard title="Gastos por categoría">
              {s.expenses_by_category.length > 0 ? (
                <ul className="flex flex-col gap-4">
                  {s.expenses_by_category.map((c) => (
                    <li key={c.name} className="flex flex-col gap-1.5">
                      <span className="flex justify-between gap-3 text-sm"><span>{c.name}</span><span className="tabular-nums">{fmt(c.total_minor)}</span></span>
                      <span aria-hidden className="h-2 rounded-full bg-[#2a2220]">
                        <span className="block h-2 rounded-full bg-[#D8B9A4]" style={{ width: `${Math.max(2, (Number(c.total_minor) / catMax) * 100)}%` }} />
                      </span>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted-foreground">No hubo gastos en este período.</p>}
            </GlassCard>
          </div>

          <GlassCard title="Día por día">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[22rem] text-left text-sm">
                <thead className="text-muted-foreground"><tr><th className="py-1.5 font-normal">Día</th><th className="py-1.5 text-right font-normal">Entró</th><th className="py-1.5 text-right font-normal">Salió</th><th className="py-1.5 text-right font-normal">Neto</th></tr></thead>
                <tbody>
                  {s.by_day.slice().reverse().map((d) => (
                    <tr key={d.date} className="border-t border-border">
                      <td className="py-2"><Link href={`/admin/caja/movimientos?desde=${d.date}&hasta=${d.date}`} className="underline-offset-4 hover:underline">{formatDayShort(d.date)}</Link></td>
                      <td className="py-2 text-right tabular-nums">{fmt(d.in_minor)}</td>
                      <td className="py-2 text-right tabular-nums">{fmt(d.out_minor)}</td>
                      <td className="py-2 text-right tabular-nums">{fmt(d.net_minor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>
        </>
      )}

      <GlassCard title="Otros datos">
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
          {Number(s.fees_minor) > 0 && (<><dt className="text-muted-foreground">Comisiones de Mercado Pago</dt><dd className="text-right tabular-nums">{fmt(s.fees_minor)}</dd></>)}
          {Number(s.extras_minor) > 0 && (<><dt className="text-muted-foreground">Adicionales cobrados al cobrar turnos</dt><dd className="text-right tabular-nums">{fmt(s.extras_minor)}</dd></>)}
          {Number(s.discounts_minor) > 0 && (<><dt className="text-muted-foreground">Descuentos hechos</dt><dd className="text-right tabular-nums">{fmt(s.discounts_minor)}</dd></>)}
          {Number(s.credit_used_minor) !== 0 && (<><dt className="text-muted-foreground">Saldo a favor usado</dt><dd className="text-right tabular-nums">{fmt(s.credit_used_minor)}</dd></>)}
          <dt className="text-muted-foreground">Saldo a favor de clientas por usar (hoy)</dt><dd className="text-right tabular-nums">{fmt(s.credit_outstanding_minor)}</dd>
          <dt className="text-muted-foreground">Turnos que ya pasaron y deben</dt><dd className="text-right tabular-nums">{pendingDone.length} · {fmt(pendingTotal)}</dd>
        </dl>
        {pendingDone.length > 0 && (
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center text-sm underline underline-offset-4">Ver los turnos que deben</summary>
            <ul className="flex flex-col divide-y divide-border text-sm">
              {pendingDone.map((p) => (
                <li key={p.appointment_id} className="flex justify-between gap-3 py-2">
                  <Link href={`/admin/turnos/${p.appointment_id}`} className="underline-offset-4 hover:underline">
                    {formatDayShort(ymdIn(p.starts_at, tz))} {formatTime(p.starts_at, tz)} · {p.client_name} · {p.service_name}
                  </Link>
                  <span className="tabular-nums">{fmt(p.due_minor)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </GlassCard>
    </>
  );
}
