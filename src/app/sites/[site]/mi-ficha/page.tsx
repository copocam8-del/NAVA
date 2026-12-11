import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CalendarDays, ChevronRight, Package } from "lucide-react";
import Link from "next/link";
import { FormMessage } from "@/components/form/form";
import { LegalLinks } from "@/components/legal/legal-links";
import { AcceptLegalCard, HealthConsentCard, PrivacySection } from "@/components/site/health-consent";
import { BookingShell } from "@/components/site/booking-shell";
import { LoyaltyCard } from "@/components/site/loyalty-card";
import { Button } from "@/components/ui/button";
import { getUser } from "@/lib/auth";
import { healthConsentText, LEGAL_VERSION } from "@/lib/legal";
import { getStudio } from "@/lib/studio";
import { siteNav } from "@/lib/site-nav";
import { serverSupabase } from "@/lib/supabase/server";
import { clientSignOutAction, createMyProfileAction } from "../client-actions";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = { title: "Mis datos", robots: { index: false } };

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
      <Button type="submit" variant="ghost" className="h-11 w-full">
        Cerrar sesión
      </Button>
    </form>
  );

  if (!profile) {
    return (
      <BookingShell studio={studio} title="Mis datos" back="/">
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
      </BookingShell>
    );
  }

  // Sprint 10 · §9: consentimiento para datos de salud y términos aceptados.
  const [{ data: consentRaw }, { data: accepted }, nav] = await Promise.all([
    supabase.rpc("my_health_consent", { p_slug: studio.slug }),
    supabase.from("legal_acceptances").select("document").eq("version", LEGAL_VERSION),
    siteNav(studio.slug),
  ]);
  const c = (consentRaw ?? {}) as { active?: boolean; via?: "client_online" | "staff_paper" | null; granted_at?: string | null; allergies?: string | null };
  const needsLegal = !((accepted as { document: string }[] | null) ?? []).some((a) => a.document === "terms");

  // «Mis datos» es solo los datos; los turnos están en /mis-turnos (D: pantallas separadas).
  return (
    <BookingShell studio={studio} title="Mis datos" subtitle={profile.email ? `Ingresaste con ${profile.email}.` : undefined} back="/">
      {sp.clave === "1" && <FormMessage state={{ ok: "Guardamos tu contraseña nueva." }} />}
      {needsLegal && <AcceptLegalCard />}
      <section aria-label="Tus datos" className="glass flex flex-col gap-4 rounded-[1.1rem] p-5">
        <ProfileForm fullName={profile.full_name} phone={profile.phone ?? ""} />
      </section>
      <HealthConsentCard text={healthConsentText(studio.name)}
        consent={{ active: !!c.active, via: c.via ?? null, grantedAt: c.granted_at ?? null, allergies: c.allergies ?? null }} />
      <LoyaltyCard slug={studio.slug} timezone={studio.timezone} />
      <Link href="/mis-turnos" className="glass flex min-h-14 items-center gap-3 rounded-[1.1rem] px-5 py-3 text-foreground hover:brightness-110">
        <CalendarDays aria-hidden strokeWidth={1.5} className="size-5 shrink-0" />
        <span className="flex-1">Ver mis turnos</span>
        <ChevronRight aria-hidden strokeWidth={1.8} className="size-4 shrink-0" />
      </Link>
      {/* Con la tienda prendida o si ya compró: sus pedidos (la barra de abajo no los tiene, como la referencia). */}
      {(nav.shop || nav.hasOrders) && (
        <Link href="/compras" className="glass flex min-h-14 items-center gap-3 rounded-[1.1rem] px-5 py-3 text-foreground hover:brightness-110">
          <Package aria-hidden strokeWidth={1.5} className="size-5 shrink-0" />
          <span className="flex-1">Mis compras</span>
          <ChevronRight aria-hidden strokeWidth={1.8} className="size-4 shrink-0" />
        </Link>
      )}
      <PrivacySection consentActive={!!c.active} />
      {signOut}
      <LegalLinks />
    </BookingShell>
  );
}
