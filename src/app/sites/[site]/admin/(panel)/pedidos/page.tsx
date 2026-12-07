import { ChevronRight, Package, Search, ShoppingBag, Store, Truck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { StatusPill } from "@/components/cleo/ui";
import { Badge, EmptyState, PageHeader } from "@/components/panel/panel-ui";
import { requirePermission } from "@/lib/auth";
import { formatDateTimeLong } from "@/lib/booking-format";
import { catalogPhotoUrl } from "@/lib/catalog-photo";
import { formatMoney } from "@/lib/money";
import { listOrders, type OrderRow } from "@/lib/shop-panel";
import { transferStates } from "@/lib/transfer-data";
import { DELIVERY_LABEL, ORDER_STATUS, orderTone } from "@/lib/shop-labels";

export const metadata: Metadata = { title: "Pedidos" };

const FILTERS = [
  { key: "preparar", label: "Para preparar", match: (o: OrderRow) => o.status === "paid" || o.status === "preparing" },
  { key: "listos", label: "Listos", match: (o: OrderRow) => o.status === "ready_for_pickup" },
  { key: "enviados", label: "Enviados", match: (o: OrderRow) => o.status === "shipped" },
  { key: "entregados", label: "Entregados", match: (o: OrderRow) => o.status === "delivered" },
  { key: "pago", label: "Esperando pago", match: (o: OrderRow) => o.status === "pending_payment" },
  { key: "cancelados", label: "Cancelados", match: (o: OrderRow) => o.status === "cancelled" || o.status === "expired" },
  { key: "todos", label: "Todos", match: () => true },
] as const;
const ICON = { pickup_studio: Store, pickup_appointment: Package, shipping: Truck };
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Pedidos de la tienda (shop.orders): para preparar primero. */
export default async function OrdersPage({ params, searchParams }: PageProps<"/sites/[site]/admin/pedidos">) {
  const { site } = await params;
  const sp = await searchParams;
  const ctx = await requirePermission(site, "shop.orders", "/admin/pedidos");
  const all = await listOrders(ctx);
  const transfers = await transferStates(ctx, [], all.filter((o) => o.status === "pending_payment").map((o) => o.id));
  const filter = FILTERS.find((f) => f.key === sp.f) ?? FILTERS[0];
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const rows = all.filter((o) => filter.match(o) && (!q || o.code.toLowerCase() === q.toLowerCase().replace("#", "") || fold(o.client_name).includes(fold(q))));
  const coordinate = all.filter((o) => o.needs_pickup_coordination);
  const pill = "flex h-11 shrink-0 items-center rounded-full border border-[#4a3f3c] bg-[#1a1516]/85 px-4 text-sm text-foreground hover:bg-[#241d1c]";
  const tz = ctx.studio.timezone;

  return (
    <>
      <PageHeader title="Pedidos" description="Lo que compraron en la tienda: preparalos, avisá y entregalos." />
      {coordinate.length > 0 && (
        <p className="glass rounded-[1.1rem] !border-[#8d4d49]/70 p-4 text-sm text-foreground">
          {coordinate.length === 1 ? "Un pedido" : `${coordinate.length} pedidos`} para coordinar el retiro: el turno donde se iba a retirar se canceló.
        </p>
      )}
      <div className="flex flex-col gap-3">
        <form action="/admin/pedidos" role="search" className="relative max-w-md">
          <input type="hidden" name="f" value={filter.key} />
          <Search aria-hidden strokeWidth={1.5} className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
          <label htmlFor="buscar-pedido" className="sr-only">Buscar por código o clienta</label>
          <input id="buscar-pedido" name="q" type="search" defaultValue={q} placeholder="Código o clienta…" maxLength={60}
            className="h-11 w-full rounded-full border border-[#4a3f3c] bg-[#141010]/85 pr-4 pl-12 text-base text-foreground placeholder:text-muted-foreground" />
        </form>
        <nav aria-label="Filtros" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
          {FILTERS.map((f) => {
            const n = all.filter(f.match).length;
            return (
              <Link key={f.key} href={`/admin/pedidos?f=${f.key}`} aria-current={filter.key === f.key ? "page" : undefined}
                className={filter.key === f.key ? "champagne flex h-11 shrink-0 items-center rounded-full px-5 text-sm font-medium" : pill}>
                {f.label}{f.key !== "todos" ? ` (${n})` : ""}
              </Link>
            );
          })}
        </nav>
      </div>

      {rows.length === 0 ? (
        <EmptyState>{all.length === 0 ? "Todavía no hay pedidos." : "No hay pedidos con ese filtro."}</EmptyState>
      ) : (
        <ul className="glass flex flex-col divide-y rounded-[1.1rem]">
          {rows.map((o) => {
            const photo = catalogPhotoUrl(o.first_photo);
            const Icon = ICON[o.delivery_method];
            return (
              <li key={o.id}>
                <Link href={`/admin/pedidos/${o.id}`} className="flex items-center gap-3 p-4 hover:bg-white/[0.03]">
                  <span className="relative size-14 shrink-0 overflow-hidden rounded-xl bg-[radial-gradient(circle_at_30%_25%,#3a2e2a,#171213)]">
                    {photo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={photo} alt="" className="size-full object-cover" />
                    ) : <ShoppingBag aria-hidden strokeWidth={1} className="absolute inset-0 m-auto size-6 text-gold/70" />}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-medium text-card-foreground">{o.client_name}</span>
                      <span className="font-mono text-sm text-muted-foreground">#{o.code}</span>
                    </span>
                    <span className="truncate text-sm text-muted-foreground">
                      {o.first_item}{o.item_count > 1 ? ` y ${o.item_count - 1} más` : ""} · {formatDateTimeLong(o.paid_at ?? o.created_at, tz)}
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <StatusPill status={orderTone(o.status)}>
                        {transfers.get(o.id)?.status === "verifying" ? "Verificando transferencia" : ORDER_STATUS[o.status]}
                      </StatusPill>
                      <span className="flex items-center gap-1 text-sm text-foreground">
                        <Icon aria-hidden strokeWidth={1.4} className="size-4 text-gold" />
                        {o.delivery_method === "pickup_appointment" && o.appointment_starts_at
                          ? `En el turno del ${formatDateTimeLong(o.appointment_starts_at, tz)}` : DELIVERY_LABEL[o.delivery_method]}
                      </span>
                      {o.needs_pickup_coordination && <Badge tone="warn">Coordinar retiro</Badge>}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="font-semibold text-foreground tabular-nums">{formatMoney(o.total_minor, o.currency)}</span>
                    <ChevronRight aria-hidden strokeWidth={1.6} className="size-5 text-foreground/70" />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
