import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CalendarDays, ChevronRight, History, Package, Settings, UserRound } from "lucide-react";
import Link from "next/link";
import { FormMessage } from "@/components/form/form";
import { LegalLinks } from "@/components/legal/legal-links";
import { AcceptLegalCard, HealthConsentCard, PrivacySection } from "@/components/site/health-consent";
import { ScreenShell } from "@/components/site/screen-shell";
import { InitialsAvatar } from "@/components/cleo/ui";
import { myBookings, splitBookings } from "@/lib/booking-data";
import { LoyaltyCard } from "@/components/site/loyalty-card";
import { Button } from "@/components/ui/button";
import { getUser } from "@/lib/auth";
import { healthConsentText, LEGAL_VERSION } from "@/lib/legal";
import { getStudio } from "@/lib/studio";
import { siteNav } from "@/lib/site-nav";
import { serverSupabase } from "@/lib/supabase/server";
import { clientSignOutAction, createMyProfileAction } from "../client-actions";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = { title: "Perfil", robots: { index: false } };

type MyProfile = { full_name: string; email: string | null; phone: string | null };

export default async function MyProfilePage({ params, searchParams }: PageProps<"/sites/[site]/mi-ficha">) {
  const { site } = await params;
  const sp = await searchParams;
  const studio = await getStudio(site);
  if (!studio) notFound();

  const user = await getUser();
  if (!user) redirect(`/ingresar?next=${encodeURIComponent("/mi-ficha")}`);

  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("my_client_profile", { p_slug: studio.slug });
  if (error) throw new Error(`No se pudo cargar la ficha: ${error.message}`);
  const profile = (data as MyProfile[])[0];

  const signOut = (
    <form action={clientSignOutAction}>
      <button type="submit" className="flex h-[3.1rem] w-full items-center justify-center rounded-[3px] border border-primary text-[0.85rem] tracking-[0.1em] text-foreground uppercase hover:bg-white/[0.03] focus-visible:outline-2 focus-visible:outline-ring">
        Cerrar sesión
      </button>
    </form>
  );

  if (!profile) {
    return (
      <ScreenShell slug={studio.slug} title="Mis datos" back={null}>
        <section className="glass flex flex-col gap-4 rounded-[1.1rem] p-5">
          <p className="text-sm text-foreground">
            Todavía no tenés tus datos cargados en {studio.name}.
          </p>
          <form action={createMyProfileAction}>
            <Button type="submit" size="lg" className="h-11 w-full">
              Crear mi ficha
            </Button>
          </form>
        </section>
        {signOut}
      </ScreenShell>
    );
  }

  // Sprint 10 · §9: consentimiento para datos de salud y términos aceptados.
  const [{ data: consentRaw }, { data: accepted }, nav, bookings] = await Promise.all([
    supabase.rpc("my_health_consent", { p_slug: studio.slug }),
    supabase.from("legal_acceptances").select("document").eq("version", LEGAL_VERSION),
    siteNav(studio.slug),
    myBookings(studio.slug),
  ]);
  const next = splitBookings(bookings).upcoming.filter((b) => b.status === "confirmed" || b.status === "pending_payment").length;
  const c = (consentRaw ?? {}) as { active?: boolean; via?: "client_online" | "staff_paper" | null; granted_at?: string | null; allergies?: string | null };
  const needsLegal = !((accepted as { document: string }[] | null) ?? []).some((a) => a.document === "terms");

  // Perfil (diseño A): iniciales en un círculo fino, nombre y email, accesos en lista con filetes y «Cerrar sesión».
  // Debajo, «Mis datos» (formulario, salud, fidelidad y privacidad), al que lleva el engranaje.
  // Sin «Notificaciones»: NAVA no tiene esa opción y no se muestran botones que no hacen nada.
  const row = "flex min-h-[3.6rem] items-center gap-4 border-b border-[#1f1d1b] py-2.5 text-foreground hover:text-primary focus-visible:outline-2 focus-visible:outline-ring";
  return (
    <ScreenShell
      slug={studio.slug}
      title="Perfil"
      titleHidden
      back={null}
      right={
        <Link href="#datos" aria-label="Mis datos" className="flex size-11 items-center justify-center rounded-full text-foreground hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-ring">
          <Settings aria-hidden strokeWidth={1.5} className="size-6" />
        </Link>
      }
      mainClassName="gap-5"
    >
      {sp.clave === "1" && <FormMessage state={{ ok: "Guardamos tu contraseña nueva." }} />}
      <section aria-label="Tu cuenta" className="relative flex flex-col items-center gap-1 text-center">
        <InitialsAvatar name={profile.full_name} className="mb-3 size-[5.6rem] text-[1.6rem]" />
        <p className="max-w-full text-[1.6rem] leading-tight font-light text-foreground [overflow-wrap:anywhere]">{profile.full_name}</p>
        {profile.email && <p className="max-w-full text-[0.92rem] text-[var(--site-muted)] [overflow-wrap:anywhere]">{profile.email}</p>}
      </section>
      <nav aria-label="Tu perfil" className="relative flex flex-col border-t border-[#1f1d1b]">
        <Link href="/mis-turnos" className={row}>
          <CalendarDays aria-hidden strokeWidth={1.2} className="size-[1.35rem] shrink-0 text-primary" />
          <span className="flex-1">Mis turnos</span>
          <span className="text-[0.85rem] text-[var(--site-muted)]">{next === 0 ? "Sin próximos" : next === 1 ? "1 próximo" : `${next} próximos`}</span>
        </Link>
        <Link href="/mis-turnos?tab=historial" className={row}>
          <History aria-hidden strokeWidth={1.2} className="size-[1.35rem] shrink-0 text-primary" />
          <span className="flex-1">Mi historial</span>
          <span className="flex items-center gap-1 text-[0.85rem] text-[var(--site-muted)]">Ver todos<ChevronRight aria-hidden strokeWidth={1.8} className="size-4" /></span>
        </Link>
        {/* Con la tienda prendida o si ya compró: sus pedidos (la barra de abajo no los tiene). */}
        {(nav.shop || nav.hasOrders) && (
          <Link href="/compras" className={row}>
            <Package aria-hidden strokeWidth={1.2} className="size-[1.35rem] shrink-0 text-primary" />
            <span className="flex-1">Mis compras</span>
            <ChevronRight aria-hidden strokeWidth={1.8} className="size-4 text-[var(--site-muted)]" />
          </Link>
        )}
        <Link href="#datos" className={row}>
          <UserRound aria-hidden strokeWidth={1.2} className="size-[1.35rem] shrink-0 text-primary" />
          <span className="flex-1">Mis datos</span>
          <ChevronRight aria-hidden strokeWidth={1.8} className="size-4 text-[var(--site-muted)]" />
        </Link>
      </nav>
      {signOut}

      <section id="datos" aria-labelledby="datos-titulo" className="relative mt-4 flex scroll-mt-4 flex-col gap-3">
        <h2 id="datos-titulo" className="site-label">Mis datos</h2>
        {profile.email && <p className="text-[0.85rem] text-[var(--site-muted)]">Ingresaste con {profile.email}.</p>}
        {needsLegal && <AcceptLegalCard />}
        <div className="glass flex flex-col gap-4 rounded-[1.1rem] p-5">
          <ProfileForm fullName={profile.full_name} phone={profile.phone ?? ""} />
        </div>
        <HealthConsentCard text={healthConsentText(studio.name)}
          consent={{ active: !!c.active, via: c.via ?? null, grantedAt: c.granted_at ?? null, allergies: c.allergies ?? null }} />
        <LoyaltyCard slug={studio.slug} timezone={studio.timezone} />
        <PrivacySection consentActive={!!c.active} />
        <LegalLinks />
      </section>
    </ScreenShell>
  );
}
