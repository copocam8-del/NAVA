import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { MyBookings } from "@/components/site/my-bookings";
import { MyCredit } from "@/components/site/my-credit";
import { MyWaitlist } from "@/components/site/my-waitlist";
import { BookingShell } from "@/components/site/booking-shell";
import { getUser } from "@/lib/auth";
import { getStudio } from "@/lib/studio";

export const metadata: Metadata = { title: "Mis turnos", robots: { index: false } };

/** «Mis turnos»: próximos y anteriores (cada uno lleva a su reserva), lista de espera y saldo a favor. */
export default async function MyBookingsPage({ params }: PageProps<"/sites/[site]/mis-turnos">) {
  const { site } = await params;
  const studio = await getStudio(site);
  if (!studio) notFound();
  const user = await getUser();
  if (!user) redirect(`/ingresar?next=${encodeURIComponent("/mis-turnos")}`);

  return (
    <BookingShell studio={studio} title="Mis turnos" back="/">
      <MyBookings slug={studio.slug} />
      <MyWaitlist slug={studio.slug} />
      <MyCredit slug={studio.slug} />
    </BookingShell>
  );
}
