import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CartView } from "@/components/shop/cart-view";
import { BookingShell } from "@/components/site/booking-shell";
import { getUser } from "@/lib/auth";
import { getPublicShop } from "@/lib/shop-data";
import { getStudio } from "@/lib/studio";
import { serverSupabase } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Tu carrito", robots: { index: false } };

export default async function CartPage({ params }: PageProps<"/sites/[site]/tienda/carrito">) {
  const { site } = await params;
  const studio = await getStudio(site);
  if (!studio) notFound();
  if (!(await getPublicShop(studio.slug))) notFound();

  const user = await getUser();
  let phone = "";
  if (user) {
    const supabase = await serverSupabase();
    const { data } = await supabase.rpc("my_client_profile", { p_slug: studio.slug });
    phone = ((data ?? []) as { phone: string | null }[])[0]?.phone ?? "";
  }

  return (
    <BookingShell studio={studio} title="Tu carrito" subtitle="Revisá tus productos" back="/tienda">
      <CartView signedIn={Boolean(user)} defaultPhone={phone} timezone={studio.timezone} />
    </BookingShell>
  );
}
