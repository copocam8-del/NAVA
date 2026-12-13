import { CalendarDays, ChevronRight } from "lucide-react";
import Link from "next/link";
import { getBookingContext, myBookings, splitBookings } from "@/lib/booking-data";
import { InitialsAvatar } from "@/components/cleo/ui";
import { formatDayTimeShort } from "@/lib/booking-format";
import { catalogPhotoUrl } from "@/lib/catalog-photo";
import { formatMoney } from "@/lib/money";
import { getPublicCatalog } from "@/lib/studio";
import { serverSupabase } from "@/lib/supabase/server";

const STATUS: Record<string, string> = {
  pending_payment: "Esperando pago",
  confirmed: "Confirmado",
  cancelled: "Cancelado",
  expired: "Vencido",
  rescheduled: "Cambiado de día",
  completed: "Atendido",
  no_show: "No asististe",
};

/**
 * Turnos del cliente en esta barbería («Mis turnos», como la primera referencia): pestañas Próximos / Historial,
 * una tarjeta por turno (fecha, foto del barbero, servicio, flecha a su reserva y «Cancelar turno») y abajo
 * «Reservar uno nuevo». Los datos, los estados y lo que se puede hacer con cada turno no cambian.
 */
export async function MyBookings({ slug, tab = "proximos" }: { slug: string; tab?: "proximos" | "historial" }) {
  const [ctx, bookings, catalog] = await Promise.all([getBookingContext(slug), myBookings(slug), getPublicCatalog(slug)]);
  if (!ctx) return null;
  const { upcoming, past } = splitBookings(bookings);
  // Transferencias (Sprint 9): las que esperan pago (como mucho una o dos) dicen en qué están.
  const supabase = await serverSupabase();
  const recent = new Date().getTime() - 2 * 86_400_000;
  const candidates = bookings.filter((b) => b.status === "pending_payment" || (b.status === "expired" && new Date(b.starts_at).getTime() > recent));
  const transfers = new Map<string, string>();
  await Promise.all(candidates.map(async (b) => {
    const { data } = await supabase.rpc("my_transfer", { p_slug: slug, p_kind: "booking", p_code: b.code });
    const t = data as { status: string; resubmit_reason: string | null } | null;
    if (t?.status === "verifying") transfers.set(b.code, b.status === "expired" ? "Transferencia sin verificar" : "Verificando transferencia");
    else if (t?.status === "awaiting_receipt" && t.resubmit_reason && b.status === "pending_payment") transfers.set(b.code, "La barbería te pide otro comprobante");
  }));
  const photoOf = (name: string) => catalogPhotoUrl(catalog?.professionals.find((p) => p.display_name === name)?.photo_path);

  const card = (b: (typeof bookings)[number], withCancel: boolean) => {
    const photo = photoOf(b.professional_name);
    const active = b.status === "confirmed" || b.status === "pending_payment";
    return (
      <li key={b.code} className="glass flex flex-col gap-3 p-4">
        <p className="text-[1.1rem] leading-tight font-light text-foreground">{formatDayTimeShort(b.starts_at, ctx.timezone)}</p>
        <Link href={`/reserva/${b.code}`} className="flex items-center gap-3 rounded-[0.8rem] focus-visible:outline-2 focus-visible:outline-ring">
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element -- foto del Storage público, ya comprimida
            <img src={photo} alt="" className="size-[3.4rem] shrink-0 rounded-full object-cover" />
          ) : (
            <InitialsAvatar name={b.professional_name} className="size-[3.4rem] text-base" />
          )}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5 [overflow-wrap:anywhere]">
            <span className="text-foreground">{b.professional_name}</span>
            <span className="text-[0.9rem] text-[var(--site-muted)]">{b.service_name}</span>
            <span className="text-[0.8rem] text-[var(--site-muted)]">
              {transfers.get(b.code) ?? STATUS[b.status]}{b.cancelled_by === "studio" ? " por la barbería" : ""} · código {b.code}
            </span>
            {Number(b.surcharge_due_in_studio_minor ?? 0) > 0 ? (
              <span className="text-[0.8rem] text-foreground">
                Recargo de {formatMoney(Number(b.surcharge_due_in_studio_minor), b.currency)}
                {b.surcharge_label ? ` (${b.surcharge_label})` : ""} que se abona en la barbería
              </span>
            ) : Number(b.surcharge_minor ?? 0) > 0 && (
              <span className="text-[0.8rem] text-[var(--site-muted)]">
                Incluye un recargo de {formatMoney(Number(b.surcharge_minor), b.currency)}{b.surcharge_label ? ` (${b.surcharge_label})` : ""}
              </span>
            )}
            {b.cancelled_by === "studio" && b.cancel_reason && (
              <span className="text-[0.8rem] text-foreground">Motivo: {b.cancel_reason}</span>
            )}
          </span>
          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#0c0c0b]">
            <ChevronRight strokeWidth={1.8} className="size-4 text-foreground" />
          </span>
          <span className="sr-only">Ver el turno</span>
        </Link>
        {withCancel && active && (
          <Link href={`/reserva/${b.code}/cancelar`} className="flex h-10 items-center justify-center rounded-[3px] border border-[#3a3633] text-[0.82rem] tracking-[0.1em] text-foreground uppercase hover:border-primary">
            Cancelar turno
          </Link>
        )}
      </li>
    );
  };

  const tabCls = (on: boolean) =>
    `flex h-10 flex-1 items-center justify-center rounded-[3px] border text-[0.82rem] tracking-[0.1em] uppercase ${on ? "champagne border-transparent font-medium" : "border-[#2a2725] text-foreground hover:border-primary"}`;

  return (
    <>
      <nav aria-label="Turnos" className="flex gap-3">
        <Link href="/mis-turnos" aria-current={tab === "proximos" ? "page" : undefined} className={tabCls(tab === "proximos")}>Próximos</Link>
        <Link href="/mis-turnos?tab=historial" aria-current={tab === "historial" ? "page" : undefined} className={tabCls(tab === "historial")}>Historial</Link>
      </nav>

      {tab === "proximos" ? (
        <section aria-label="Próximos" className="flex flex-col gap-3">
          {upcoming.length > 0 && <ul className="flex flex-col gap-3">{upcoming.map((b) => card(b, true))}</ul>}
          <div className="flex flex-col items-center gap-3 py-5 text-center">
            <CalendarDays aria-hidden strokeWidth={1} className="size-10 text-primary" />
            <p className="text-[0.95rem] text-[var(--site-muted)]">
              {bookings.length === 0 ? "Todavía no tenés turnos en esta barbería." : upcoming.length > 0 ? "Aún no tenés más turnos." : "No tenés turnos próximos."}
            </p>
            {ctx.online_booking_enabled && (
              <Link href="/reservar" className="champagne flex h-11 items-center justify-center px-8 text-[0.82rem] font-medium tracking-[0.1em] uppercase hover:brightness-105">
                Reservar uno nuevo
              </Link>
            )}
          </div>
        </section>
      ) : (
        <section aria-label="Historial" className="flex flex-col gap-3">
          {past.length > 0 ? (
            <ul className="flex flex-col gap-3">{past.map((b) => card(b, false))}</ul>
          ) : (
            <p className="py-5 text-center text-[0.95rem] text-[var(--site-muted)]">Todavía no tenés turnos anteriores.</p>
          )}
        </section>
      )}
    </>
  );
}
