import { CalendarDays, ChevronRight, History, MessageCircle, Scissors, ShoppingBag, UserRound } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import { SiteChrome } from "@/components/cleo/site-chrome";
import { appointmentTone, GlassCard, InitialsAvatar, StatusPill } from "@/components/cleo/ui";
import { BarbersSection } from "@/components/site/barbers-section";
import { HomeBand } from "@/components/site/home-band";
import { buttonVariants } from "@/components/ui/button";
import { getUser } from "@/lib/auth";
import { getBookingContext, myNextBooking } from "@/lib/booking-data";
import { formatDayTimeShort } from "@/lib/booking-format";
import { catalogPhotoUrl } from "@/lib/catalog-photo";
import { contactItems } from "@/lib/contact";
import { siteNav } from "@/lib/site-nav";
import { getPublicCatalog, getStudio } from "@/lib/studio";
import { LegalLinks } from "@/components/legal/legal-links";
import { LoyaltyCard } from "@/components/site/loyalty-card";

const PENDING = "Pendiente de pago";

// Inicio del sitio de una barbería, como `pantallas-2`: saludo, «Reservar turno», próximo turno, accesos y la
// foto con las franjas. Todos los datos son reales (get_public_studio, get_public_catalog y, con sesión, las
// reservas del propio cliente). Debajo sigue lo demás (fidelidad, barberos, contacto y seña); los servicios
// están en /servicios.
export default async function StudioHome({ params }: PageProps<"/sites/[site]">) {
  const { site } = await params;
  const studio = await getStudio(site);
  if (!studio) notFound();

  const contact = contactItems(studio.contact);
  const [user, catalog, booking] = await Promise.all([getUser(), getPublicCatalog(studio.slug), getBookingContext(studio.slug)]);
  const bookingEnabled = Boolean(booking?.online_booking_enabled);
  const firstName = typeof user?.user_metadata?.full_name === "string" ? user.user_metadata.full_name.split(" ")[0] : null;

  // Próximo turno del cliente (solo si tiene sesión y uno activo).
  const next = user ? await myNextBooking(studio.slug) : null;
  const nextPro = next ? catalog?.professionals.find((p) => p.display_name === next.professional_name) : undefined;
  const nextPhoto = catalogPhotoUrl(nextPro?.photo_path);

  const hasServices = Boolean(catalog && catalog.services.length > 0);
  const nav = await siteNav(studio.slug, { hasServices });

  // Accesos de la referencia (Servicios · Mi perfil · Historial), solo a secciones que existen; con la tienda
  // visible, también Tienda.
  const tiles: { href: string; icon: LucideIcon; title: string }[] = [
    ...(hasServices ? [{ href: "/servicios", icon: Scissors, title: "Servicios" }] : []),
    ...(nav.shop ? [{ href: "/tienda", icon: ShoppingBag, title: "Tienda" }] : []),
    { href: user ? "/mi-ficha" : "/ingresar", icon: UserRound, title: "Mi perfil" },
    { href: user ? "/mis-turnos?tab=historial" : "/ingresar?next=%2Fmis-turnos%3Ftab%3Dhistorial", icon: History, title: "Historial" },
  ];

  return (
    <SiteChrome items={nav.items}>
      <section aria-labelledby="hola" className="flex flex-col gap-[0.2rem]">
        <h1 id="hola" className="font-sans text-[1.7rem] leading-tight font-semibold tracking-normal text-foreground">
          Hola{firstName ? `, ${firstName}` : ""} <span aria-hidden>👋</span>
        </h1>
        <p className="text-[0.97rem] text-[#aaa29b]">¿Listo para tu próximo corte?</p>
      </section>

      {bookingEnabled && (
        <Link
          href="/reservar"
          className="champagne relative mt-[1.6rem] flex h-[4.375rem] items-center justify-center rounded-[0.8rem] px-14 text-[clamp(1.1rem,5.6vw,1.3rem)] font-medium whitespace-nowrap shadow-[inset_0_1px_0_rgb(255_255_255/0.35)] hover:brightness-105 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <CalendarDays aria-hidden strokeWidth={1.4} className="absolute left-6 size-8" />
          Reservar turno
          <ChevronRight aria-hidden strokeWidth={2} className="absolute right-[1.1rem] size-[1.4rem]" />
        </Link>
      )}

      {next && (
        <section aria-labelledby="proximo" className="mt-[1.9rem] flex flex-col gap-[0.85rem]">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="proximo" className="font-sans text-[1.06rem] font-semibold tracking-normal text-foreground">Próximo turno</h2>
            <Link href="/mis-turnos" className="flex items-center text-[0.8rem] text-[#aaa29b] hover:text-foreground">
              Ver todos <ChevronRight aria-hidden strokeWidth={1.6} className="size-3.5" />
            </Link>
          </div>
          <div className="glass flex gap-[1.1rem] rounded-[0.8rem] p-[0.6rem] pr-4">
            {nextPhoto ? (
              // eslint-disable-next-line @next/next/no-img-element -- foto del Storage público, ya comprimida
              <img src={nextPhoto} alt="" className="h-[6.6rem] w-[5.4rem] shrink-0 rounded-[0.55rem] object-cover" />
            ) : (
              <InitialsAvatar name={next.professional_name} className="h-[6.6rem] w-[5.4rem] rounded-[0.55rem] text-xl" />
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-1 py-1.5 [overflow-wrap:anywhere]">
              <p className="text-[clamp(1rem,5vw,1.15rem)] leading-tight font-medium text-foreground">{formatDayTimeShort(next.starts_at, studio.timezone)}</p>
              <p className="text-[0.97rem] leading-snug text-[#aaa29b]">{next.service_name} · con {next.professional_name}</p>
              {next.status === "pending_payment" && (
                <StatusPill status={appointmentTone(next.status)} className="self-start">{PENDING}</StatusPill>
              )}
              <Link
                href={`/reserva/${next.code}`}
                className="mt-auto flex h-7 w-full max-w-[14rem] items-center justify-center rounded-[0.5rem] border border-[#3a3633] text-[0.8rem] text-foreground hover:bg-white/5"
              >
                Ver detalle
              </Link>
            </div>
          </div>
        </section>
      )}

      <nav aria-label="Accesos" className={`mt-5 grid gap-[1.2rem] ${tiles.length === 4 ? "grid-cols-2 min-[400px]:grid-cols-4" : "grid-cols-3"}`}>
        {tiles.map((t) => (
          <Link
            key={t.title}
            href={t.href}
            className="glass flex h-[4.375rem] flex-col items-center justify-center gap-1.5 rounded-[0.8rem] text-[0.8rem] font-semibold text-foreground hover:brightness-110 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <t.icon aria-hidden strokeWidth={1.4} className="size-[1.6rem] text-[var(--decor-icon,#eee2d9)]" />
            {t.title}
          </Link>
        ))}
      </nav>

      <HomeBand />

      <div className="flex flex-col gap-7">
        {user && <LoyaltyCard slug={studio.slug} timezone={studio.timezone} />}

        {studio.description && (
          <GlassCard>
            <p className="whitespace-pre-line text-foreground">{studio.description}</p>
            {bookingEnabled && (
              <Link href="/reservar" className={buttonVariants({ size: "lg", className: "self-start" })}>
                Reservar turno
              </Link>
            )}
          </GlassCard>
        )}

        {catalog && <BarbersSection catalog={catalog} />}

        {contact.length > 0 && (
          <GlassCard title="Contacto" icon={MessageCircle} anchor="contacto">
            <ul className="flex flex-col gap-3">
              {contact.map((item) => (
                <li key={item.key} className="flex flex-col">
                  <span className="text-sm text-muted-foreground">{item.label}</span>
                  {item.href ? (
                    <a
                      href={item.href}
                      className="text-foreground underline decoration-gold/60 underline-offset-4"
                      rel="noopener noreferrer"
                      target={item.href.startsWith("https://") ? "_blank" : undefined}
                    >
                      {item.value}
                    </a>
                  ) : (
                    <span className="text-foreground">{item.value}</span>
                  )}
                </li>
              ))}
            </ul>
          </GlassCard>
        )}

        <GlassCard title="Seña y cancelaciones">
          <ul className="flex list-disc flex-col gap-1 pl-5 text-card-foreground marker:text-gold">
            <li>Para reservar se abona una seña del {studio.deposit_percent}% del total (salvo en los servicios que no piden seña).</li>
            <li>
              Si cancelás o reprogramás con {studio.cancellation_window_hours} horas o más de anticipación, conservás la seña.
            </li>
            <li>Con menos anticipación, la seña se pierde.</li>
          </ul>
          {studio.policy_text && <p className="whitespace-pre-line text-sm text-muted-foreground">{studio.policy_text}</p>}
        </GlassCard>
        <LegalLinks className="pb-4" />
      </div>
    </SiteChrome>
  );
}
