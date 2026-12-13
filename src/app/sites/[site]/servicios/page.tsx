import type { Metadata } from "next";
import { ChevronRight, Scissors } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ScreenShell } from "@/components/site/screen-shell";
import { getBookingContext } from "@/lib/booking-data";
import { stepUrl } from "@/lib/booking-format";
import { catalogPhotoUrl } from "@/lib/catalog-photo";
import { formatPrice } from "@/lib/money";
import { getPublicCatalog, getStudio } from "@/lib/studio";

export const metadata: Metadata = { title: "Servicios" };

// Servicios de la barbería, como `pantallas-2`: tarjetas con la foto a la izquierda (fundida en la tarjeta),
// nombre, precio y flecha, agrupadas por categoría. Tocar un servicio arranca la reserva con ese servicio
// (solo con las reservas online prendidas y si algún barbero lo hace). Datos reales (get_public_catalog).
export default async function ServicesPage({ params }: PageProps<"/sites/[site]/servicios">) {
  const { site } = await params;
  const studio = await getStudio(site);
  if (!studio) notFound();
  const [catalog, booking] = await Promise.all([getPublicCatalog(studio.slug), getBookingContext(studio.slug)]);
  const bookingEnabled = Boolean(booking?.online_booking_enabled);
  const services = catalog?.services ?? [];
  const groups = [
    ...(catalog?.categories ?? []).map((c) => ({ key: c.id, title: c.name, items: services.filter((s) => s.category_id === c.id) })),
    { key: "otros", title: "Otros servicios", items: services.filter((s) => !s.category_id) },
  ].filter((g) => g.items.length > 0);
  // Con una sola categoría no hace falta el título del grupo (la referencia no los tiene).
  const showGroupTitles = groups.length > 1;

  return (
    <ScreenShell slug={studio.slug} title="Servicios" hasServices={services.length > 0}>
      {groups.length === 0 && (
        <p className="glass rounded-[0.8rem] p-5 text-foreground">Todavía no hay servicios para mostrar.</p>
      )}
      {groups.map((g) => (
        <section key={g.key} aria-labelledby={showGroupTitles ? `grupo-${g.key}` : undefined} className="flex flex-col gap-3 not-first:mt-3">
          {showGroupTitles && (
            <h2 id={`grupo-${g.key}`} className="text-[0.75rem] font-semibold tracking-[0.14em] text-[#c2b2a4] uppercase">{g.title}</h2>
          )}
          <ul className="flex flex-col gap-3">
            {g.items.map((s) => {
              const photo = catalogPhotoUrl(s.photo_path);
              const bookable = bookingEnabled && s.professional_ids.length > 0;
              const body = (
                <>
                  {photo ? (
                    // eslint-disable-next-line @next/next/no-img-element -- foto del Storage público, ya comprimida
                    <img src={photo} alt="" className="nava-service-photo" />
                  ) : (
                    <span aria-hidden className="flex w-[clamp(6.25rem,38%,8.6rem)] shrink-0 items-center justify-center bg-[#1b1a18]">
                      <Scissors strokeWidth={1.2} className="size-9 text-[var(--decor-icon,#eee2d9)]" />
                    </span>
                  )}
                  <span className="flex min-w-0 flex-1 flex-col justify-center gap-1 py-3 pl-3.5 [overflow-wrap:anywhere]">
                    <span className="text-[clamp(0.97rem,4.5vw,1.06rem)] leading-snug font-semibold text-foreground">{s.name}</span>
                    <span className="text-[clamp(0.97rem,4.5vw,1.06rem)] leading-snug font-semibold whitespace-nowrap text-foreground">
                      {formatPrice(s.price_minor, s.price_is_from, catalog!.currency)}
                    </span>
                  </span>
                  {bookable && <ChevronRight aria-hidden strokeWidth={1.8} className="mr-3 size-5 shrink-0 self-center text-foreground" />}
                </>
              );
              const cls = "glass flex min-h-[7.3rem] overflow-hidden rounded-[0.8rem]";
              return (
                <li key={s.id}>
                  {bookable ? (
                    <Link href={stepUrl(s.id)} className={`${cls} hover:brightness-110 focus-visible:outline-2 focus-visible:outline-ring`}>{body}</Link>
                  ) : (
                    <div className={cls}>{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {services.some((s) => s.price_is_from) && (
        <p className="mt-2 text-sm text-[#aaa29b]">«Desde»: el precio final depende del barbero o del trabajo, y se confirma al reservar.</p>
      )}
    </ScreenShell>
  );
}
