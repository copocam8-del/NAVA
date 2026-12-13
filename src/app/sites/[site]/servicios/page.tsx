import type { Metadata } from "next";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ScreenShell } from "@/components/site/screen-shell";
import { getBookingContext } from "@/lib/booking-data";
import { stepUrl } from "@/lib/booking-format";
import { catalogPhotoUrl } from "@/lib/catalog-photo";
import { formatPrice } from "@/lib/money";
import { getPublicCatalog, getStudio } from "@/lib/studio";
import { formatDuration } from "@/lib/time";

export const metadata: Metadata = { title: "Servicios" };

// Servicios de la barbería (diseño A): lista con filetes finos, nombre y duración a la izquierda, precio en
// champagne a la derecha, agrupada por categoría. La foto, solo si la barbería subió una (miniatura chica). Tocar un servicio arranca la reserva con ese servicio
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
        <p className="text-[var(--site-muted)]">Todavía no hay servicios para mostrar.</p>
      )}
      {groups.map((g) => (
        <section key={g.key} aria-labelledby={showGroupTitles ? `grupo-${g.key}` : undefined} className="flex flex-col not-first:mt-6">
          {showGroupTitles && <h2 id={`grupo-${g.key}`} className="site-label mb-1">{g.title}</h2>}
          <ul className="flex flex-col">
            {g.items.map((s) => {
              const photo = catalogPhotoUrl(s.photo_path);
              const bookable = bookingEnabled && s.professional_ids.length > 0;
              const body = (
                <>
                  {photo && (
                    // eslint-disable-next-line @next/next/no-img-element -- foto que subió la barbería (Storage público)
                    <img src={photo} alt="" className="size-12 shrink-0 rounded-[3px] object-cover" />
                  )}
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5 [overflow-wrap:anywhere]">
                    <span className="text-[1.03rem] leading-snug text-foreground">{s.name}</span>
                    <span className="text-[0.8rem] text-[var(--site-muted)]">{formatDuration(s.duration_minutes)}</span>
                  </span>
                  <span className="shrink-0 text-[0.95rem] whitespace-nowrap text-primary">
                    {formatPrice(s.price_minor, s.price_is_from, catalog!.currency)}
                  </span>
                  {bookable && <ChevronRight aria-hidden strokeWidth={1.3} className="-mr-1 size-4 shrink-0 text-[#7d7771]" />}
                </>
              );
              const cls = "flex min-h-[4.4rem] items-center gap-3.5 border-b border-[#1f1d1b] py-3";
              return (
                <li key={s.id}>
                  {bookable ? (
                    <Link href={stepUrl(s.id)} className={`${cls} hover:bg-white/[0.03] focus-visible:outline-2 focus-visible:outline-ring`}>{body}</Link>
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
        <p className="mt-4 text-[0.8rem] text-[var(--site-muted)]">«Desde»: el precio final depende del barbero o del trabajo, y se confirma al reservar.</p>
      )}
    </ScreenShell>
  );
}
