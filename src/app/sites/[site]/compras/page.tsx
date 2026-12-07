import { ChevronRight, Package, ShoppingBag } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { StatusPill } from "@/components/cleo/ui";
import { BookingShell } from "@/components/site/booking-shell";
import { buttonVariants } from "@/components/ui/button";
import { getUser } from "@/lib/auth";
import { formatDateTimeLong } from "@/lib/booking-format";
import { formatMoney } from "@/lib/money";
import { myOrders, photoUrl, shopVisible } from "@/lib/shop-data";
import { ORDER_STATUS, orderTone } from "@/lib/shop-labels";
import { getStudio } from "@/lib/studio";

export const metadata: Metadata = { title: "Mis compras", robots: { index: false } };

/** "Mis compras": los pedidos de la clienta en este estudio (los en curso primero). */
export default async function MyPurchasesPage({ params }: PageProps<"/sites/[site]/compras">) {
  const { site } = await params;
  const studio = await getStudio(site);
  if (!studio) notFound();
  if (!(await getUser())) redirect(`/ingresar?next=${encodeURIComponent("/compras")}`);
  const [orders, shop] = await Promise.all([myOrders(studio.slug), shopVisible(studio.slug)]);

  return (
    <BookingShell studio={studio} title="Mis compras" subtitle="Seguimiento de tus pedidos">
      {orders.length === 0 ? (
        <div className="glass flex flex-col items-start gap-3 rounded-[1.1rem] p-5">
          <Package aria-hidden strokeWidth={1.3} className="size-10 text-gold" />
          <p className="text-foreground">Todavía no compraste en {studio.name}.</p>
          {shop && <Link href="/tienda" className={buttonVariants({ className: "h-11" })}>Ir a la tienda</Link>}
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {orders.map((o) => {
            const photo = photoUrl(o.first_photo);
            return (
              <li key={o.code}>
                <Link href={`/compras/${o.code}`} className="glass flex items-center gap-3 rounded-[1.1rem] p-3 hover:brightness-110">
                  <span className="relative size-16 shrink-0 overflow-hidden rounded-xl bg-[radial-gradient(circle_at_30%_25%,#3a2e2a,#171213)]">
                    {photo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={photo} alt="" className="size-full object-cover" />
                    ) : <ShoppingBag aria-hidden strokeWidth={1} className="absolute inset-0 m-auto size-7 text-gold/70" />}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="truncate font-medium text-foreground">
                      {o.first_item}{o.item_count > 1 ? ` y ${o.item_count - 1} más` : ""}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      #{o.code} · {formatDateTimeLong(o.created_at, studio.timezone)}
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <StatusPill status={orderTone(o.status)}>{ORDER_STATUS[o.status]}</StatusPill>
                      <span className="text-sm font-semibold text-foreground tabular-nums">{formatMoney(o.total_minor, o.currency)}</span>
                    </span>
                  </span>
                  <ChevronRight aria-hidden strokeWidth={1.6} className="size-5 shrink-0 text-foreground/80" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </BookingShell>
  );
}
