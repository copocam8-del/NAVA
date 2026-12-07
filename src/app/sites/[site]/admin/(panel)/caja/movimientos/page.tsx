import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EmptyState, PageHeader } from "@/components/panel/panel-ui";
import { buttonVariants } from "@/components/ui/button";
import { can, requireStaff } from "@/lib/auth";
import { formatDayShort } from "@/lib/booking-format";
import { cashPeriod, listMovements } from "@/lib/cash-data";
import { GROUP_LABEL, GROUPS, METHOD_SHORT } from "@/lib/cash-labels";
import { formatMoney } from "@/lib/money";
import { CashTabs } from "../cash-tabs";
import { MovementList } from "../movement-list";
import { PeriodNav } from "../period-nav";

export const metadata: Metadata = { title: "Movimientos de caja" };

const PAGE = 100;
const METHODS = ["cash", "transfer", "debit_card", "credit_card", "mercadopago_studio", "mercadopago_online", "client_credit"] as const;

/**
 * Todo lo que entró y salió en un solo lugar (K19): señas online y en la barbería, saldos,
 * tienda, devoluciones, saldo a favor usado (no suma), gastos, ingresos, retiros y ajustes.
 */
export default async function MovementsPage({ params, searchParams }: PageProps<"/sites/[site]/admin/caja/movimientos">) {
  const { site } = await params;
  const q = await searchParams;
  const ctx = await requireStaff(site, "/admin/caja/movimientos");
  if (!can(ctx, "cash.read")) notFound();
  const reports = can(ctx, "reports.read");
  const tz = ctx.studio.timezone;
  const period = reports ? cashPeriod(q, tz) : cashPeriod({}, tz);
  const group = typeof q.g === "string" && (GROUPS as readonly string[]).includes(q.g) ? q.g : null;
  const method = typeof q.m === "string" && (METHODS as readonly string[]).includes(q.m) ? q.m : null;
  const search = typeof q.q === "string" ? q.q.trim().slice(0, 60) : "";
  const page = Math.max(0, Math.min(100, Number(q.pag) || 0));

  const rows = await listMovements(ctx, {
    from: period.desde, to: period.hasta, groups: group ? [group] : null, methods: method ? [method] : null,
    search: search || null, limit: PAGE, offset: page * PAGE,
  });
  const total = Number(rows[0]?.total_count ?? 0);
  const keep = {
    p: period.key === "rango" ? null : period.key, desde: period.key === "rango" ? period.desde : null,
    hasta: period.key === "rango" ? period.hasta : null, g: group, m: method, q: search || null,
  };
  const href = (extra: Record<string, string | null>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...keep, ...extra })) if (v) qs.set(k, v);
    return `/admin/caja/movimientos?${qs.toString()}`;
  };
  const csv = `/admin/caja/movimientos/csv?${new URLSearchParams(Object.entries(keep).filter(([, v]) => v) as [string, string][]).toString()}`;
  const complete = rows.length === total;
  const money = rows.filter((r) => r.method !== "client_credit");
  const inSum = money.reduce((s, r) => s + Math.max(Number(r.amount_minor), 0), 0);
  const outSum = money.reduce((s, r) => s + Math.min(Number(r.amount_minor), 0), 0);
  const cur = rows[0]?.currency ?? ctx.studio.currency ?? "ARS";
  const chip = "flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm";
  const chipOn = "champagne border-transparent font-semibold text-primary-foreground";
  const chipOff = "border-[#4a3f3c] bg-[#1a1516]/85 text-foreground hover:bg-[#241d1c]";
  const title = period.isToday ? "hoy" : period.desde === period.hasta ? formatDayShort(period.desde) : `${formatDayShort(period.desde)} al ${formatDayShort(period.hasta)}`;

  return (
    <>
      <PageHeader title="Movimientos" description={`Todo lo que entró y salió: ${title}.`} />
      <CashTabs ctx={ctx} active="movimientos" />
      <PeriodNav base="/admin/caja/movimientos" active={period.key} desde={period.desde} hasta={period.hasta}
        keep={{ g: group, m: method, q: search || null }} allowRange onlyToday={!reports} />

      <nav aria-label="Tipo de movimiento" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        <Link href={href({ g: null, pag: null })} className={`${chip} ${!group ? chipOn : chipOff}`}>Todos</Link>
        {GROUPS.map((g) => (
          <Link key={g} href={href({ g, pag: null })} aria-current={group === g ? "page" : undefined} className={`${chip} ${group === g ? chipOn : chipOff}`}>
            {GROUP_LABEL[g]}
          </Link>
        ))}
      </nav>
      <div className="flex flex-wrap items-end gap-2">
        <form method="get" action="/admin/caja/movimientos" className="flex flex-1 flex-wrap items-end gap-2">
          {Object.entries({ ...keep, q: null }).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
          <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm">Buscar (cliente, código o descripción)
            <input name="q" defaultValue={search} maxLength={60} className="h-11 rounded-xl border border-input/80 bg-[#141010]/80 px-3 text-base" />
          </label>
          <label className="flex flex-col gap-1 text-sm">Medio
            <select name="m" defaultValue={method ?? ""} className="h-11 rounded-xl border border-input/80 bg-[#141010]/80 px-3 text-base">
              <option value="">Todos</option>
              {METHODS.map((m) => <option key={m} value={m}>{METHOD_SHORT[m]}</option>)}
            </select>
          </label>
          <button type="submit" className={buttonVariants({ variant: "outline", className: "h-11" })}>Filtrar</button>
        </form>
        {reports && (
          <a href={csv} className={buttonVariants({ variant: "outline", className: "h-11 gap-2" })}>
            <Download aria-hidden className="size-4" /> Exportar CSV
          </a>
        )}
      </div>

      {rows.length > 0 && complete && (
        <p className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-foreground">
          <span>Entró <strong className="tabular-nums">{formatMoney(inSum, cur)}</strong></span>
          <span>Salió <strong className="tabular-nums">{formatMoney(-outSum, cur)}</strong></span>
          <span>Neto <strong className="tabular-nums">{formatMoney(inSum + outSum, cur)}</strong></span>
          <span className="text-muted-foreground">(el saldo a favor usado no suma)</span>
        </p>
      )}

      {rows.length > 0 ? <MovementList rows={rows} timezone={tz} showDate={!period.isToday} /> : <EmptyState>No hay movimientos con esos filtros.</EmptyState>}

      {total > PAGE && (
        <nav aria-label="Páginas" className="flex items-center justify-between gap-3 text-sm">
          {page > 0 ? <Link href={href({ pag: String(page - 1) })} className={buttonVariants({ variant: "outline", className: "h-11" })}>← Anteriores</Link> : <span />}
          <span className="text-muted-foreground">{page * PAGE + 1}–{Math.min(total, (page + 1) * PAGE)} de {total}</span>
          {(page + 1) * PAGE < total ? <Link href={href({ pag: String(page + 1) })} className={buttonVariants({ variant: "outline", className: "h-11" })}>Siguientes →</Link> : <span />}
        </nav>
      )}
    </>
  );
}
