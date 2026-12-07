import { Download, HandCoins, Receipt } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GlassCard, StatCard } from "@/components/cleo/ui";
import { EmptyState, PageHeader } from "@/components/panel/panel-ui";
import { buttonVariants } from "@/components/ui/button";
import { can, requireStaff } from "@/lib/auth";
import { formatDayShort, formatTime, ymdIn } from "@/lib/booking-format";
import { cashPeriod } from "@/lib/cash-data";
import { loadCatalog } from "@/lib/catalog-data";
import { type CommissionRow, formatPercent, periodLabel, summarizeCommissions } from "@/lib/commission-report";
import { commissionReport } from "@/lib/commissions-data";
import { formatMoney } from "@/lib/money";
import { PeriodNav } from "../caja/period-nav";

export const metadata: Metadata = { title: "Comisiones" };

const select = "h-11 rounded-xl border border-input/80 bg-[#141010]/80 px-3 text-base text-foreground";

/**
 * Comisiones por profesional: solo un reporte (no mueve plata ni toca la caja). La base decide qué
 * ve cada una: reports.read, todo el estudio; una profesional, solo lo suyo.
 */
export default async function CommissionsPage({ params, searchParams }: PageProps<"/sites/[site]/admin/comisiones">) {
  const { site } = await params;
  const q = await searchParams;
  const ctx = await requireStaff(site, "/admin/comisiones");
  const all = can(ctx, "reports.read");
  const tz = ctx.studio.timezone;
  const period = cashPeriod({ p: "mes", ...q }, tz);
  const pros = all ? (await loadCatalog(ctx)).professionals : [];
  const pro = all && typeof q.pro === "string" && pros.some((p) => p.id === q.pro) ? q.pro : null;
  const report = await commissionReport(ctx, period.desde, period.hasta, pro);
  if (!report.available && report.reason === "forbidden" && all) notFound();

  const fmt = (m: number) => formatMoney(Number(m), ctx.studio.currency);
  const qs = new URLSearchParams({
    ...(period.key === "rango" ? { desde: period.desde, hasta: period.hasta } : { p: period.key }),
    ...(pro ? { pro } : {}),
  }).toString();

  return (
    <>
      <PageHeader title="Comisiones" description={`${periodLabel(period.desde, period.hasta)} · ${all ? "todo el estudio" : "tus turnos"}`} />
      {!report.available ? (
        <EmptyState>
          {report.reason === "forbidden"
            ? "Tu cuenta no está vinculada a una profesional del estudio: pedile a la dueña que la vincule."
            : "Las comisiones todavía no están disponibles en este estudio."}
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <PeriodNav base="/admin/comisiones" active={period.key} desde={period.desde} hasta={period.hasta} keep={{ pro }} allowRange />
            <div className="flex flex-wrap items-end gap-2">
              {all && (
                <form method="get" className="flex items-end gap-2">
                  {period.key === "rango" ? (
                    <>
                      <input type="hidden" name="desde" value={period.desde} />
                      <input type="hidden" name="hasta" value={period.hasta} />
                    </>
                  ) : (
                    <input type="hidden" name="p" value={period.key} />
                  )}
                  <label className="sr-only" htmlFor="pro">Profesional</label>
                  <select id="pro" name="pro" defaultValue={pro ?? ""} className={select}>
                    <option value="">Todas las profesionales</option>
                    {pros.map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
                  </select>
                  <button type="submit" className={buttonVariants({ variant: "outline", className: "h-11" })}>Ver</button>
                </form>
              )}
              <a href={`/admin/comisiones/csv?${qs}`} className={buttonVariants({ variant: "outline", className: "h-11 gap-2" })}>
                <Download aria-hidden className="size-4" /> CSV
              </a>
            </div>
          </div>
          <CommissionsBody rows={report.rows} fmt={fmt} tz={tz} />
        </>
      )}
    </>
  );
}

function CommissionsBody({ rows, fmt, tz }: { rows: CommissionRow[]; fmt: (m: number) => string; tz: string }) {
  if (rows.length === 0) return <EmptyState>No hay turnos atendidos en este período.</EmptyState>;
  const s = summarizeCommissions(rows);
  return (
    <>
      <p className="text-sm text-muted-foreground">
        Sobre lo cobrado de cada turno atendido (precio acordado + adicionales − descuentos), con el % que tenía la profesional
        cuando se cerró el turno. Es solo un reporte: no mueve plata ni toca la caja.
      </p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StatCard icon={HandCoins} value={fmt(s.commission_minor)} label="Comisiones" hint={`${s.appointments} ${s.appointments === 1 ? "turno atendido" : "turnos atendidos"}`} />
        <StatCard icon={Receipt} value={fmt(s.base_minor)} label="Base (lo cobrado)" />
      </div>
      <GlassCard title="Por profesional">
        <table className="w-full text-left text-sm">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1.5 font-normal">Profesional</th>
              <th className="py-1.5 text-right font-normal">Turnos</th>
              <th className="py-1.5 text-right font-normal">Base</th>
              <th className="py-1.5 text-right font-normal">Comisión</th>
            </tr>
          </thead>
          <tbody>
            {s.professionals.map((p) => (
              <tr key={p.professional_id} className="border-t border-border/60">
                <td className="py-2">{p.professional_name}</td>
                <td className="py-2 text-right tabular-nums">{p.appointments}</td>
                <td className="py-2 text-right tabular-nums">{fmt(p.base_minor)}</td>
                <td className="py-2 text-right font-medium tabular-nums">{fmt(p.commission_minor)}</td>
              </tr>
            ))}
            <tr className="border-t border-border font-semibold">
              <td className="py-2">Total</td>
              <td className="py-2 text-right tabular-nums">{s.appointments}</td>
              <td className="py-2 text-right tabular-nums">{fmt(s.base_minor)}</td>
              <td className="py-2 text-right tabular-nums">{fmt(s.commission_minor)}</td>
            </tr>
          </tbody>
        </table>
      </GlassCard>
      <GlassCard title="Turnos">
        <ul className="flex flex-col divide-y divide-border/60 text-sm">
          {rows.map((r) => (
            <li key={r.appointment_id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <span>
                {formatDayShort(ymdIn(r.starts_at, tz))} {formatTime(r.starts_at, tz)} · {r.professional_name} · {r.service_name}
              </span>
              <span className="tabular-nums text-muted-foreground">
                {fmt(r.base_minor)} × {formatPercent(r.commission_percent)} % ={" "}
                <span className="font-medium text-foreground">{fmt(r.commission_minor)}</span>
              </span>
            </li>
          ))}
        </ul>
      </GlassCard>
    </>
  );
}
