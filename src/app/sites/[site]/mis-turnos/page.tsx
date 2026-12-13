import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { MyBookings } from "@/components/site/my-bookings";
import { MyCredit } from "@/components/site/my-credit";
import { MyWaitlist } from "@/components/site/my-waitlist";
import { CalendarPlus } from "lucide-react";
import Link from "next/link";
import { ScreenShell } from "@/components/site/screen-shell";
import { getBookingContext } from "@/lib/booking-data";
import { getUser } from "@/lib/auth";
import { getStudio } from "@/lib/studio";

export const metadata: Metadata = { title: "Mis turnos", robots: { index: false } };

/** «Mis turnos»: próximos y anteriores (cada uno lleva a su reserva), lista de espera y saldo a favor. */
export default async function MyBookingsPage({ params, searchParams }: PageProps<"/sites/[site]/mis-turnos">) {
  const { site } = await params;
  const tab = (await searchParams).tab === "historial" ? "historial" : "proximos";
  const studio = await getStudio(site);
  if (!studio) notFound();
  const user = await getUser();
  if (!user) redirect(`/ingresar?next=${encodeURIComponent("/mis-turnos")}`);

  const ctx = await getBookingContext(studio.slug);

  // Como la primera referencia: pestañas, tarjetas y «Reservar uno nuevo»; el calendario de arriba también reserva.
  return (
    <ScreenShell
      slug={studio.slug}
      title="Mis turnos"
      back="/"
      right={ctx?.online_booking_enabled ? (
        <Link href="/reservar" aria-label="Reservar un turno nuevo" className="flex size-11 items-center justify-center rounded-full text-foreground hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-ring">
          <CalendarPlus aria-hidden strokeWidth={1.5} className="size-6" />
        </Link>
      ) : undefined}
    >
      <MyBookings slug={studio.slug} tab={tab} />
      {tab === "proximos" && <MyWaitlist slug={studio.slug} />}
      <MyCredit slug={studio.slug} />
    </ScreenShell>
  );
}
