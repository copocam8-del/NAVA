import { DollarSign, ShoppingBag, ShoppingCart, Star } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GlassCard, StatCard } from "@/components/cleo/ui";
import { EmptyState, PageHeader } from "@/components/panel/panel-ui";
import { can, requireStaff } from "@/lib/auth";
import { addDays, formatDateTimeLong, localToInstant, ymdIn } from "@/lib/booking-format";
import { catalogPhotoUrl } from "@/lib/catalog-photo";
import { formatMoney } from "@/lib/money";
import { loadSales } from "@/lib/shop-panel";
import { ShopTabs } from "../shop-tabs";
import { SalesChart } from "./sales-chart";

export const metadata: Metadata = { title: "Productos vendidos" };

const PERIODS = [7, 30, 90] as const;
const dayLabel = (ymd: string) => `${Number(ymd.slice(8, 10))}/${Number(ymd.slice(5, 7))}`;

/**
 * "Productos vendidos" (T20, ref-ventas.png): solo pedidos pagados y no cancelados,
 * por la fecha del pago en la hora de la barbería. Sin "% vs. período anterior" (D5);
 * la curva y las categorías se muestran solo si hay datos suficientes.
 */
export default async function SoldPage({ params, searchParams }: PageProps<"/sites/[site]/admin/productos/vendidos">) {
  const { site } = await params;
  const sp = await searchParams;
  const ctx = await requireStaff(site, "/admin/productos/vendidos");
  if (!can(ctx, "shop.manage") && !can(ctx, "reports.read")) notFound();
  const tz = ctx.studio.timezone;
  const period = PERIODS.find((p) => String(p) === sp.dias) ?? 30;
  const today = ymdIn(new Date(), tz);
  const firstDay = addDays(today, -(period - 1));
  const s = await loadSales(ctx, localToInstant(firstDay, "00:00", tz)!, localToInstant(addDays(today, 1), "00:00", tz)!);
  const cur = s.currency;

  const byDay = new Map(s.by_day.map((d) => [d.day, Number(d.total_minor)]));
  const days = Array.from({ length: period }, (_, i) => {
    const d = addDays(firstDay, i);
    return { day: d, label: dayLabel(d), total: byDay.get(d) ?? 0 };
  });
  const top = s.ranking[0];
  const catMax = Math.max(...s.by_category.map((c) => Number(c.total_minor)), 1);
  const pill = "flex h-11 shrink-0 items-center rounded-full border border-[#434140] bg-[#171615]/85 px-4 text-sm text-foreground hover:bg-[#201f1d]";

  return (
    <>
      <PageHeader title="Productos vendidos" description="Seguimiento de tus ventas y productos más elegidos." />
      <ShopTabs ctx={ctx} active="vendidos" />
      <nav aria-label="Período" className="flex flex-wrap gap-2">
        {PERIODS.map((p) => (
          <Link key={p} href={`/admin/productos/vendidos?dias=${p}`} aria-current={p === period ? "page" : undefined}
            className={p === period ? "champagne flex h-11 items-center rounded-full px-5 text-sm font-medium" : pill}>
            Últimos {p} días
          </Link>
        ))}
      </nav>

      {s.orders === 0 ? (
        <EmptyState>No hubo ventas de la tienda en los últimos {period} días.</EmptyState>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard icon={ShoppingBag} value={String(s.units)} label="Productos vendidos" />
            <StatCard icon={DollarSign} value={formatMoney(Number(s.total_minor), cur)} label="Ventas totales" hint="Sin el costo de envío" />
            <StatCard icon={ShoppingCart} value={String(s.orders)} label="Compras realizadas" />
            {top && <StatCard icon={Star} value={top.name} label="Producto más vendido" hint={`${top.units} ${top.units === 1 ? "unidad" : "unidades"}`} />}
          </div>

          <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
            {s.by_day.length >= 2 ? (
              <GlassCard title="Evolución de ventas">
                <SalesChart days={days} currency={cur} />
              </GlassCard>
            ) : (
              <GlassCard title="Evolución de ventas">
                <p className="text-sm text-muted-foreground">La curva aparece cuando haya ventas en al menos dos días distintos.</p>
              </GlassCard>
            )}
            <GlassCard title="Categorías más vendidas">
              {s.by_category.length >= 2 ? (
                <ul className="flex flex-col gap-4">
                  {s.by_category.map((c) => {
                    const pct = Math.round((Number(c.total_minor) / Number(s.total_minor)) * 100);
                    return (
                      <li key={c.name} className="flex flex-col gap-1.5">
                        <span className="flex justify-between gap-3 text-sm text-foreground">
                          <span>{c.name}</span>
                          <span className="tabular-nums">{pct}% · {formatMoney(Number(c.total_minor), cur)}</span>
                        </span>
                        <span aria-hidden className="h-2 rounded-full bg-[#262422]">
                          <span className="block h-2 rounded-full bg-[#D2BBA9]" style={{ width: `${Math.max(2, (Number(c.total_minor) / catMax) * 100)}%` }} />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {s.by_category.length === 1 ? `Todo lo vendido es de «${s.by_category[0].name}».` : ""} Aparece cuando haya ventas de al menos dos categorías.
                </p>
              )}
            </GlassCard>
          </div>

          <GlassCard title="Más vendidos">
            <ol className="flex flex-col divide-y divide-border">
              {s.ranking.slice(0, 10).map((r, i) => {
                const photo = catalogPhotoUrl(r.photo_path);
                return (
                  <li key={r.product_id} className="flex items-center gap-3 py-2.5">
                    <span className="w-6 text-sm text-muted-foreground tabular-nums">{i + 1}.</span>
                    {photo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={photo} alt="" className="size-10 rounded-lg object-cover" />
                    ) : <span aria-hidden className="size-10 rounded-lg bg-[radial-gradient(circle_at_30%_25%,#33312f,#141312)]" />}
                    <span className="flex-1 text-foreground">{r.name}</span>
                    <span className="text-sm text-foreground tabular-nums">{r.units} u. · {formatMoney(Number(r.total_minor), cur)}</span>
                  </li>
                );
              })}
            </ol>
          </GlassCard>

          <GlassCard title="Últimas ventas" more={{ href: "/admin/pedidos?f=todos", label: "Ver pedidos" }}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-normal">Fecha</th>
                    <th className="py-2 pr-3 font-normal">Producto</th>
                    <th className="py-2 pr-3 font-normal">Categoría</th>
                    <th className="py-2 pr-3 text-right font-normal">Cantidad</th>
                    <th className="py-2 pr-3 text-right font-normal">Precio</th>
                    <th className="py-2 pr-3 text-right font-normal">Total</th>
                    <th className="py-2 font-normal">Cliente</th>
                  </tr>
                </thead>
                <tbody className="text-foreground">
                  {s.recent.map((r, i) => (
                    <tr key={i} className="border-t border-border">
                      <td className="py-2.5 pr-3 whitespace-nowrap">{formatDateTimeLong(r.paid_at, tz)}</td>
                      <td className="py-2.5 pr-3">{r.product_name}{r.variant_label ? ` · ${r.variant_label}` : ""}</td>
                      <td className="py-2.5 pr-3">{r.category ?? "—"}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{r.quantity}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{formatMoney(Number(r.unit_price_minor), cur)}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{formatMoney(Number(r.line_total_minor), cur)}</td>
                      <td className="py-2.5">{r.client_name ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>
        </>
      )}
    </>
  );
}
