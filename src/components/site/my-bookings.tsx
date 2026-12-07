import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { getBookingContext, myBookings, splitBookings } from "@/lib/booking-data";
import { formatDateTimeLong } from "@/lib/booking-format";
import { formatMoney } from "@/lib/money";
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

/** Turnos del cliente en esta barbería («Mis turnos»): próximos y anteriores, cada uno lleva a su reserva. */
export async function MyBookings({ slug }: { slug: string }) {
  const [ctx, bookings] = await Promise.all([getBookingContext(slug), myBookings(slug)]);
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

  const list = (items: typeof bookings) => (
    <ul className="glass flex flex-col divide-y divide-border/70 overflow-hidden rounded-[1.1rem]">
      {items.map((b) => (
        <li key={b.code}>
          <Link href={`/reserva/${b.code}`} className="flex items-center gap-3 p-4 hover:bg-white/5">
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="font-medium break-words text-foreground">{b.service_name} · {b.professional_name}</span>
              <span className="text-sm text-muted-foreground">{formatDateTimeLong(b.starts_at, ctx.timezone)}</span>
              <span className="text-sm break-words text-muted-foreground">
                {transfers.get(b.code) ?? STATUS[b.status]}{b.cancelled_by === "studio" ? " por la barbería" : ""} · código {b.code}
              </span>
              {Number(b.surcharge_due_in_studio_minor ?? 0) > 0 ? (
                <span className="text-sm break-words text-foreground">
                  Recargo de {formatMoney(Number(b.surcharge_due_in_studio_minor), b.currency)}
                  {b.surcharge_label ? ` (${b.surcharge_label})` : ""} que se abona en la barbería
                </span>
              ) : Number(b.surcharge_minor ?? 0) > 0 && (
                <span className="text-sm break-words text-muted-foreground">
                  Incluye un recargo de {formatMoney(Number(b.surcharge_minor), b.currency)}{b.surcharge_label ? ` (${b.surcharge_label})` : ""}
                </span>
              )}
              {b.cancelled_by === "studio" && b.cancel_reason && (
                <span className="text-sm break-words text-foreground">Motivo: {b.cancel_reason}</span>
              )}
            </span>
            <ChevronRight aria-hidden strokeWidth={1.8} className="size-4 shrink-0 text-muted-foreground" />
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <section aria-labelledby="proximos" className="flex flex-col gap-3">
        <h2 id="proximos" className="text-lg font-semibold text-foreground">Próximos</h2>
        {upcoming.length > 0 ? list(upcoming) : (
          <p className="text-sm text-muted-foreground">
            {bookings.length === 0 ? "Todavía no tenés turnos en esta barbería." : "No tenés turnos próximos."}
          </p>
        )}
        {ctx.online_booking_enabled && (
          <Link href="/reservar" className="self-start text-sm text-foreground underline underline-offset-4">Reservar un turno nuevo</Link>
        )}
      </section>
      {past.length > 0 && (
        <section aria-labelledby="anteriores" className="flex flex-col gap-3">
          <h2 id="anteriores" className="text-lg font-semibold text-foreground">Anteriores</h2>
          {list(past)}
        </section>
      )}
    </>
  );
}
