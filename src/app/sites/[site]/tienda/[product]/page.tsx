import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CartButton } from "@/components/shop/cart-store";
import { ProductPurchase } from "@/components/shop/product-purchase";
import { BookingShell } from "@/components/site/booking-shell";
import { getPublicProduct, photoUrl } from "@/lib/shop-data";
import { getStudio } from "@/lib/studio";

export async function generateMetadata({ params }: PageProps<"/sites/[site]/tienda/[product]">): Promise<Metadata> {
  const { site, product } = await params;
  const studio = await getStudio(site);
  const p = studio && /^[a-z0-9-]{1,70}$/.test(product) ? await getPublicProduct(studio.slug, product) : null;
  return { title: p?.name ?? "Producto" };
}

/** Ficha de producto (SHOP-02): fotos, opciones con su stock y precio, todo de la base. */
export default async function ProductPage({ params }: PageProps<"/sites/[site]/tienda/[product]">) {
  const { site, product } = await params;
  const studio = await getStudio(site);
  if (!studio || !/^[a-z0-9-]{1,70}$/.test(product)) notFound();
  const p = await getPublicProduct(studio.slug, product);
  if (!p) notFound();

  return (
    <BookingShell studio={studio} title={p.name} subtitle={p.category_name ?? undefined} back="/tienda" right={<CartButton />}>
      <ProductPurchase
        name={p.name}
        currency={studio.currency}
        photos={p.photos.map((x) => photoUrl(x)).filter((x): x is string => !!x)}
        option1Name={p.option1_name}
        option2Name={p.option2_name}
        priceMinor={p.price_minor}
        priceIsFrom={p.price_is_from}
        variants={p.variants.map((v) => ({ ...v, photo_url: photoUrl(v.photo_path) }))}
      />
      {p.description && (
        <section aria-label="Descripción" className="glass rounded-[1.1rem] p-5">
          <p className="whitespace-pre-line text-foreground">{p.description}</p>
        </section>
      )}
    </BookingShell>
  );
}
