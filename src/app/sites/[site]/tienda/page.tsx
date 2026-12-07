import { Search, ShoppingBag } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CartButton, QuickAdd } from "@/components/shop/cart-store";
import { BookingShell } from "@/components/site/booking-shell";
import { formatPrice } from "@/lib/money";
import { availabilityText } from "@/lib/shop-labels";
import { getPublicShop, photoUrl } from "@/lib/shop-data";
import { getStudio } from "@/lib/studio";

export const metadata: Metadata = { title: "Tienda" };

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Tienda de la barbería (SHOP-01): todo de la base, sin stock exacto (T4) ni corazones (SHOP-08). */
export default async function ShopPage({ params, searchParams }: PageProps<"/sites/[site]/tienda">) {
  const { site } = await params;
  const sp = await searchParams;
  const studio = await getStudio(site);
  if (!studio) notFound();
  const shop = await getPublicShop(studio.slug);
  if (!shop || shop.products.length === 0) notFound();

  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const cat = typeof sp.cat === "string" && shop.categories.some((c) => c.id === sp.cat) ? sp.cat : null;
  const products = shop.products.filter(
    (p) => (!cat || p.category_id === cat) && (!q || fold(p.name).includes(fold(q))),
  );
  const chip = "flex h-11 shrink-0 items-center rounded-full border border-[#4a3f3c] bg-[#1a1516]/85 px-4 text-sm text-foreground hover:bg-[#241d1c]";
  const chipOn = "champagne flex h-11 shrink-0 items-center rounded-full px-5 text-sm font-medium";
  const qs = (c: string | null) => {
    const u = new URLSearchParams();
    if (c) u.set("cat", c);
    if (q) u.set("q", q);
    const s = u.toString();
    return s ? `/tienda?${s}` : "/tienda";
  };

  return (
    <BookingShell studio={studio} title="Tienda" subtitle={`Productos de ${studio.name}`} right={<CartButton />}>
      <form action="/tienda" role="search" className="relative">
        {cat && <input type="hidden" name="cat" value={cat} />}
        <Search aria-hidden strokeWidth={1.5} className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
        <label htmlFor="buscar" className="sr-only">Buscar productos</label>
        <input
          id="buscar" name="q" type="search" defaultValue={q} placeholder="Buscar productos…" maxLength={60}
          className="h-12 w-full rounded-full border border-[#4a3f3c] bg-[#141010]/85 pr-4 pl-12 text-base text-foreground placeholder:text-muted-foreground"
        />
      </form>

      {shop.categories.length > 0 && (
        <nav aria-label="Categorías" className="-mx-[1.4rem] flex gap-2 overflow-x-auto px-[1.4rem] pb-1">
          <Link href={qs(null)} aria-current={!cat ? "page" : undefined} className={!cat ? chipOn : chip}>Todos</Link>
          {shop.categories.map((c) => (
            <Link key={c.id} href={qs(c.id)} aria-current={cat === c.id ? "page" : undefined} className={cat === c.id ? chipOn : chip}>
              {c.name}
            </Link>
          ))}
        </nav>
      )}

      {products.length === 0 ? (
        <p className="glass rounded-[1.1rem] p-5 text-foreground">
          No encontramos productos{q ? ` con «${q}»` : ""}. <Link href="/tienda" className="underline underline-offset-4">Ver todos</Link>
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-[0.85rem]">
          {products.map((p) => {
            const photo = photoUrl(p.photo_path);
            const tag = availabilityText(p.availability);
            const out = p.availability.state === "out";
            return (
              <li key={p.id} className="glass relative flex flex-col overflow-hidden rounded-[1.25rem]">
                <Link href={`/tienda/${p.slug}`} className="flex flex-1 flex-col focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="relative block aspect-square w-full bg-[radial-gradient(circle_at_30%_25%,#3a2e2a,#171213)]">
                    {photo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={photo} alt="" className={`size-full object-cover ${out ? "opacity-50" : ""}`} />
                    ) : (
                      <ShoppingBag aria-hidden strokeWidth={1} className="absolute inset-0 m-auto size-12 text-gold/70" />
                    )}
                    {tag && (
                      <span className={`absolute top-2 left-2 rounded-full border px-2.5 py-[0.2rem] text-[0.75rem] font-medium ${out
                        ? "border-[#8d4d49] bg-status-cancel text-status-cancel-foreground"
                        : "border-[#d4b59d] bg-status-pending text-status-pending-foreground"}`}>
                        {tag}
                      </span>
                    )}
                  </span>
                  {/* El texto deja lugar al botón "+" de la esquina: nunca pasa por debajo. */}
                  <span className="flex flex-col gap-0.5 p-3 pr-14">
                    <span className="text-[0.95rem] leading-snug font-medium text-foreground">{p.name}</span>
                    <span className="text-[1.02rem] font-semibold text-foreground tabular-nums">
                      {formatPrice(p.price_minor, p.price_is_from, shop.currency)}
                    </span>
                  </span>
                </Link>
                {!out && (
                  <span className="absolute right-2 bottom-2">
                    {p.single_variant_id ? (
                      <QuickAdd variantId={p.single_variant_id} name={p.name} />
                    ) : (
                      <Link href={`/tienda/${p.slug}`} aria-label={`Elegir opciones de ${p.name}`}
                        className="flex size-11 items-center justify-center rounded-full border border-[#d4b59d]/60 bg-[#2a2324]/95 text-lg text-foreground">
                        +
                      </Link>
                    )}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {shop.products.some((p) => p.price_is_from) && (
        <p className="text-sm text-muted-foreground">«Desde»: el precio depende del talle, color u opción que elijas.</p>
      )}
    </BookingShell>
  );
}
