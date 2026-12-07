import { Activity, AlertTriangle, Building2, CalendarCheck, CircleDollarSign, type LucideIcon, Store, TrendingUp } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { AutoRefresh, BarChart, LineChart, SplitBar } from "@/components/charts/charts";
import { MonthCalendar } from "@/components/cleo/month-calendar";
import { GlassCard, PageTitle, StatCard } from "@/components/cleo/ui";
import { buttonVariants } from "@/components/ui/button";
import { changeVsPrevious, parsePeriod, timeAgoEs } from "@/lib/chart-scale";
import { formatMoney } from "@/lib/money";
import { ACTIVITY_LABEL, dayLabel, monthLabel } from "@/lib/platform";
import { adminActivity, adminBusiness, adminCalendar, adminMovement, adminOverview, adminRanking } from "@/lib/platform-data";

export const metadata: Metadata = { title: "Inicio" };

const TZ = "America/Argentina/Buenos_Aires";
const ACT_ICON: Record<string, LucideIcon> = { booking: CalendarCheck, order: Store, transfer: CircleDollarSign, admin: Building2, setup: TrendingUp, billing: AlertTriangle };

function delta(cur: number, prev: number): string | undefined {
  const c = changeVsPrevious(cur, prev);
  if (!c) return undefined;
  return c.dir === "same" ? "igual que el período anterior" : `${c.dir === "up" ? "↑" : "↓"} ${c.pct}% contra el período anterior`;
}

/**
 * Tablero de NAVA Admin (Sprint 12, estilo de docs/diseno/ref-panel-administrativo.png). Solo números
 * agregados y eventos sin datos de clientes. Filtros en la dirección: ?dias=7|30|90&estudio=<slug>&mes=YYYY-MM.
 */
export default async function PlatformHome({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const days = parsePeriod(sp.dias);
  const studios = await adminOverview();
  const selected = studios.find((s) => s.slug === sp.estudio) ?? null;
  const tenant = selected?.id ?? null;
  const todayYmd = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
  const ym = /^\d{4}-\d{2}$/.test(sp.mes ?? "") ? sp.mes! : todayYmd.slice(0, 7);
  const [mov, biz, cal, rank, act] = await Promise.all([
    adminMovement(days, tenant), adminBusiness(12), adminCalendar(`${ym}-01`, tenant), adminRanking(days), adminActivity(10),
  ]);
  const t = mov.totals, p = mov.previous;
  const labels = mov.series.map((s) => dayLabel(s.day));
  const thisMonth = biz.months[biz.months.length - 1], lastMonth = biz.months[biz.months.length - 2];
  const operating = biz.status.active + biz.status.trial + biz.status.past_due;
  const qs = (o: Record<string, string | null>) => {
    const u = new URLSearchParams();
    const base: Record<string, string | null> = { dias: String(days), estudio: selected?.slug ?? null, mes: sp.mes ?? null, ...o };
    for (const [k, v] of Object.entries(base)) if (v) u.set(k, v);
    return `/?${u.toString()}`;
  };
  const [y, m] = ym.split("-").map(Number);
  const shift = (d: number) => { const dt = new Date(Date.UTC(y, m - 1 + d, 1)); return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`; };
  const dayCount = sp.dia && /^\d{4}-\d{2}-\d{2}$/.test(sp.dia) ? (cal[sp.dia] ?? 0) : null;
  const pctOf = (n: number) => (t.appointments > 0 ? Math.round((n / t.appointments) * 100) : 0);

  return (
    <>
      <AutoRefresh seconds={60} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageTitle title="Panel de NAVA" description="Tu negocio y el movimiento de todas las barberías ✨" />
        <Link href="/estudios/nuevo" className={buttonVariants({ className: "h-11" })}>Nueva barbería</Link>
      </div>

      {/* Filtros (B2): período y barbería, en la dirección */}
      <div className="flex flex-wrap items-center gap-3">
        <nav aria-label="Período" className="flex gap-1 rounded-full border border-[#4a3f3c] p-1">
          {[7, 30, 90].map((d) => (
            <Link key={d} href={qs({ dias: String(d) })} aria-current={d === days ? "page" : undefined}
              className={`min-h-9 rounded-full px-4 py-1.5 text-sm ${d === days ? "champagne font-semibold text-primary-foreground" : "text-foreground hover:bg-white/5"}`}>
              {d} días
            </Link>
          ))}
        </nav>
        <form method="get" action="/" className="flex items-center gap-2">
          <input type="hidden" name="dias" value={days} />
          <label htmlFor="barbería" className="sr-only">Barbería</label>
          <select id="barbería" name="barbería" defaultValue={selected?.slug ?? ""} className="h-11 rounded-full border border-[#4a3f3c] bg-[#141010]/80 px-4 text-sm text-foreground">
            <option value="">Todas las barberías</option>
            {studios.filter((s) => !s.slug.startsWith("e2e-")).map((s) => <option key={s.id} value={s.slug}>{s.name}</option>)}
          </select>
          <button type="submit" className="h-11 rounded-full border border-[#4a3f3c] px-4 text-sm text-foreground hover:bg-white/5">Ver</button>
        </form>
      </div>

      {/* Tarjetas con curva */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={CircleDollarSign} value={formatMoney(Number(thisMonth?.income_minor ?? 0))} label="Abonos cobrados este mes"
          hint={lastMonth ? delta(Number(thisMonth.income_minor), Number(lastMonth.income_minor)) : undefined}
          series={biz.months.map((x) => Number(x.income_minor))} />
        <StatCard icon={Building2} value={String(operating)} label="Barberías operando"
          hint={`${biz.status.active} activos · ${biz.status.trial} en prueba · ${biz.status.suspended} suspendidos`} />
        <StatCard icon={CalendarCheck} value={t.appointments.toLocaleString("es-AR")} label={`Turnos, últimos ${days} días${selected ? ` · ${selected.name}` : ""}`}
          hint={delta(t.appointments, p.appointments)} series={mov.series.map((s) => s.appointments)} />
        <StatCard icon={TrendingUp} value={formatMoney(Number(t.deposits_minor))} label={`Señas cobradas, ${days} días`}
          hint={delta(Number(t.deposits_minor), Number(p.deposits_minor))} series={mov.series.map((s) => Number(s.deposits_minor))} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <GlassCard title={`Turnos por día${selected ? ` · ${selected.name}` : " · todas las barberías"}`} className="xl:col-span-2">
          <LineChart title="Turnos por día" labels={labels} series={[{ name: "Turnos", values: mov.series.map((s) => s.appointments) }]} />
        </GlassCard>
        <GlassCard title="Calendario de turnos">
          <MonthCalendar ym={ym} counts={cal} todayYmd={todayYmd}
            prevHref={qs({ mes: shift(-1), dia: null })} nextHref={qs({ mes: shift(1), dia: null })} dayHref={(d) => qs({ mes: ym, dia: d })} />
          {dayCount !== null && <p role="status" className="text-sm text-foreground">El {dayLabel(sp.dia!)}: {dayCount} {dayCount === 1 ? "turno" : "turnos"}.</p>}
        </GlassCard>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <GlassCard title="Señas y ventas de la tienda" className="xl:col-span-2">
          <LineChart title="Señas y ventas de la tienda por día" kind="money" labels={labels} series={[
            { name: "Señas", values: mov.series.map((s) => Number(s.deposits_minor)) },
            { name: "Ventas de la tienda", values: mov.series.map((s) => Number(s.sales_minor)) },
          ]} />
          <p className="text-sm text-muted-foreground">Ventas del período: {formatMoney(Number(t.sales_minor))}{delta(Number(t.sales_minor), Number(p.sales_minor)) ? ` (${delta(Number(t.sales_minor), Number(p.sales_minor))})` : ""}.</p>
        </GlassCard>
        <GlassCard title="Reservas">
          <SplitBar a={{ label: "Online", value: t.online }} b={{ label: "Cargadas por la barbería", value: t.manual }} />
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div><dt className="text-muted-foreground">Cancelaciones</dt><dd className="text-xl tabular-nums text-foreground">{t.cancelled} <span className="text-sm text-muted-foreground">({pctOf(t.cancelled)}%)</span></dd></div>
            <div><dt className="text-muted-foreground">Faltas</dt><dd className="text-xl tabular-nums text-foreground">{t.no_shows} <span className="text-sm text-muted-foreground">({pctOf(t.no_shows)}%)</span></dd></div>
            <div className="col-span-2"><dt className="text-muted-foreground">Clientes nuevos</dt>
              <dd className="text-xl tabular-nums text-foreground">{t.new_clients} <span className="text-sm text-muted-foreground">{delta(t.new_clients, p.new_clients) ?? ""}</span></dd></div>
          </dl>
        </GlassCard>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <GlassCard title="Ingresos por abonos (12 meses)">
          <BarChart title="Ingresos por abonos por mes" kind="money" labels={biz.months.map((x) => monthLabel(x.month))}
            series={[{ name: "Abonos", values: biz.months.map((x) => Number(x.income_minor)) }]} />
        </GlassCard>
        <GlassCard title="Altas y bajas de barberías">
          <BarChart title="Altas y bajas de barberías por mes" labels={biz.months.map((x) => monthLabel(x.month))} series={[
            { name: "Altas", values: biz.months.map((x) => x.new_studios) },
            { name: "Bajas (suspendidos)", values: biz.months.map((x) => x.lost_studios) },
          ]} />
        </GlassCard>
        <GlassCard title="Abonos">
          <ul className="flex flex-col gap-2 text-sm">
            <li className="flex justify-between"><span className="text-foreground">Vencidos</span><span className="tabular-nums text-foreground">{biz.billing.vencido}</span></li>
            <li className="flex justify-between"><span className="text-foreground">Por vencer (7 días)</span><span className="tabular-nums text-foreground">{biz.billing.por_vencer}</span></li>
            <li className="flex justify-between"><span className="text-foreground">Sin abono cargado</span><span className="tabular-nums text-foreground">{biz.billing.sin_abono}</span></li>
          </ul>
          <Link href="/abonos" className="text-sm underline underline-offset-4">Ver abonos →</Link>
        </GlassCard>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <GlassCard title="Actividad en vivo">
          {act.length === 0 ? <p className="text-sm text-muted-foreground">Todavía no hay movimiento.</p> : (
            <ul className="flex flex-col gap-3">
              {act.map((a, i) => {
                const Icon = ACT_ICON[a.kind.split(/[_.]/)[0]] ?? Activity;
                return (
                  <li key={i} className="flex items-center gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-[#4a3f3c]"><Icon aria-hidden className="size-4 text-foreground" /></span>
                    <span className="flex min-w-0 flex-col">
                      <span className="text-sm text-foreground">{a.studio}: {ACTIVITY_LABEL[a.kind] ?? a.kind}</span>
                      <span className="text-xs text-muted-foreground">{timeAgoEs(a.at)}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">Se actualiza solo cada minuto. Sin datos de clientes.</p>
        </GlassCard>
        <GlassCard title={`Barberías con más uso (${days} días)`}>
          <ol className="flex flex-col gap-2">
            {rank.filter((r) => r.status !== "suspended").slice(0, 8).map((r, i) => (
              <li key={r.id}>
                <Link href={`/estudios/${r.id}`} className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-[#1d1716]/85 p-3 hover:bg-white/5">
                  <span className="text-sm text-foreground">{i + 1}. {r.name}{r.risk.length > 0 && <span className="ml-2 text-status-cancel-foreground">⚠ poco uso</span>}</span>
                  <span className="text-sm tabular-nums text-muted-foreground">{r.appointments} turnos · {r.orders} pedidos</span>
                </Link>
              </li>
            ))}
          </ol>
          <Link href="/uso" className="text-sm underline underline-offset-4">Ver uso y barberías en riesgo →</Link>
        </GlassCard>
      </div>
    </>
  );
}
