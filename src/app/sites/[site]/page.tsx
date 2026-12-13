import { ChevronRight, MessageCircle } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BrandCompact } from "@/components/cleo/brand";
import { SiteChrome } from "@/components/cleo/site-chrome";
import { appointmentTone, GlassCard, InitialsAvatar, StatusPill } from "@/components/cleo/ui";
import { BarbersSection } from "@/components/site/barbers-section";
import { buttonVariants } from "@/components/ui/button";
import { getUser } from "@/lib/auth";
import { getBookingContext, myNextBooking } from "@/lib/booking-data";
import { formatDateTimeLong } from "@/lib/booking-format";
import { catalogPhotoUrl } from "@/lib/catalog-photo";
import { contactItems } from "@/lib/contact";
import { siteNav } from "@/lib/site-nav";
import { getPublicCatalog, getStudio } from "@/lib/studio";
import { studioBrand } from "@/lib/studio-brand";
import { LegalLinks } from "@/components/legal/legal-links";
import { LoyaltyCard } from "@/components/site/loyalty-card";

const PENDING = "Pendiente de pago";

// Inicio del sitio de una barbería (diseño A: minimalista negro y champagne, líneas finas): marca arriba, saludo
// grande en letra fina, próximo turno, «Reservar turno» y accesos en lista con filetes. Sin fotos de relleno. Todos
// los datos son reales (get_public_studio, get_public_catalog y, con sesión, las reservas del propio cliente).
// Debajo sigue lo demás (fidelidad, barberos, descripción, contacto y seña); los servicios están en /servicios.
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

  // Accesos, solo a secciones que existen; con la tienda visible, también Tienda.
  const links: { href: string; title: string }[] = [
    ...(hasServices ? [{ href: "/servicios", title: "Servicios" }] : []),
    { href: user ? "/mis-turnos" : "/ingresar?next=%2Fmis-turnos", title: "Mis turnos" },
    ...(nav.shop ? [{ href: "/tienda", title: "Tienda" }] : []),
    { href: user ? "/mi-ficha" : "/ingresar", title: "Perfil" },
  ];
  const brand = studioBrand(studio);

  return (
    <SiteChrome items={nav.items}>
      <header className="flex items-center justify-between gap-4">
        <BrandCompact brand={brand} />
        {!brand.ownBrand && (
          <span className="min-w-0 truncate text-[0.68rem] tracking-[0.22em] text-[var(--site-muted)] uppercase">{studio.name}</span>
        )}
      </header>

      <section aria-labelledby="hola" className="mt-14 flex flex-col gap-2.5">
        <h1 id="hola" className="text-[clamp(2.1rem,10vw,2.45rem)] leading-[1.08] text-foreground [overflow-wrap:anywhere]">
          Hola{firstName ? `, ${firstName}` : ""}.
        </h1>
        <p className="text-[0.95rem] text-[var(--site-muted)]">¿Listo para tu próximo corte?</p>
      </section>

      <div className="mt-10 h-px bg-[var(--site-line)]" />

      {next && (
        <section aria-labelledby="proximo" className="flex flex-col gap-2 py-6">
          <h2 id="proximo" className="site-label">Próximo turno</h2>
          <p className="text-[1.25rem] leading-snug font-light text-foreground [overflow-wrap:anywhere] first-letter:uppercase">{formatDateTimeLong(next.starts_at, studio.timezone)}</p>
          <div className="flex items-center gap-3">
            {nextPhoto ? (
              // eslint-disable-next-line @next/next/no-img-element -- foto que subió la barbería (Storage público)
              <img src={nextPhoto} alt="" className="size-9 shrink-0 rounded-full object-cover" />
            ) : (
              <InitialsAvatar name={next.professional_name} className="size-9 text-xs" />
            )}
            <p className="text-[0.92rem] text-[var(--site-muted)] [overflow-wrap:anywhere]">{next.service_name} · con {next.professional_name}</p>
          </div>
          {next.status === "pending_payment" && (
            <StatusPill status={appointmentTone(next.status)} className="self-start">{PENDING}</StatusPill>
          )}
          <div className="mt-1 flex gap-6 text-[0.85rem]">
            <Link href={`/reserva/${next.code}`} className="text-primary underline-offset-4 hover:underline">Ver detalle</Link>
            <Link href="/mis-turnos" className="text-[var(--site-muted)] underline-offset-4 hover:text-foreground hover:underline">Ver todos</Link>
          </div>
        </section>
      )}

      {bookingEnabled && (
        <Link
          href="/reservar"
          className={`champagne flex h-[3.4rem] items-center justify-center text-[0.92rem] font-medium tracking-[0.1em] uppercase hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${next ? "" : "mt-8"}`}
        >
          Reservar turno
        </Link>
      )}

      <nav aria-label="Accesos" className="mt-7">
        <ul>
          {links.map((l) => (
            <li key={l.title}>
              <Link href={l.href} className="flex min-h-[3.6rem] items-center justify-between border-b border-[#1f1d1b] text-[1rem] text-foreground hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">
                {l.title}
                <ChevronRight aria-hidden strokeWidth={1.3} className="size-[1.1rem] text-[#7d7771]" />
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="mt-10 flex flex-col gap-7">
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
