import type { Metadata } from "next";
import { simulatedPaymentsEnabled } from "@/lib/app-env";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Countdown } from "@/components/site/countdown";
import { PayDepositButton, PaymentWatcher } from "@/components/site/payment";
import { BookingShell } from "@/components/site/booking-shell";
import { PayChoice, TransferPanel, type ClientTransfer, type PaymentOptions } from "@/components/site/transfer-panel";
import { Button, buttonVariants } from "@/components/ui/button";
import { getUser } from "@/lib/auth";
import { getBookingContext, myBookingTerms, myBookings } from "@/lib/booking-data";
import { CLIENT_STATUS, closedExplanation, deadlineNotice } from "@/lib/booking-terms";
import { formatDateTimeLong, formatTime, timezoneLabel } from "@/lib/booking-format";
import { contactItems } from "@/lib/contact";
import { formatMoney } from "@/lib/money";
import { paymentsConfig } from "@/lib/payments/config";
import { getStudio } from "@/lib/studio";
import { serverSupabase } from "@/lib/supabase/server";
import { formatDuration } from "@/lib/time";
import { payDepositAction, releaseBookingAction, simulatePaymentAction } from "../../reservar/actions";

export const metadata: Metadata = { title: "Tu reserva", robots: { index: false } };

const STATUS = CLIENT_STATUS;

type MyPayment = {
  status: string;
  outcome: string | null;
  refund_status: string | null;
  refund_reason: string | null;
  amount_minor: number;
  currency: string;
};

const REFUND_WHY: Record<string, string> = {
  late_slot_taken: "Tu pago llegó cuando la reserva ya había vencido y otra persona tomó el horario.",
  late_released: "Tu pago llegó después de que se liberó la reserva.",
  late_past: "Tu pago llegó cuando el horario del turno ya había pasado.",
  duplicate: "La seña ya estaba pagada y recibimos un pago de más.",
  studio_cancelled: "La barbería canceló el turno y te devuelve la seña.",
  late_credit_spent: "Tu pago llegó cuando la reserva ya había vencido y el saldo a favor que usaba ya se había usado en otra.",
};

export default async function BookingPage({ params, searchParams }: PageProps<"/sites/[site]/reserva/[code]">) {
  const { site, code } = await params;
  const q = await searchParams;
  const studio = await getStudio(site);
  if (!studio) notFound();
  if (!/^[2-9A-HJKMNP-Z]{6}$/i.test(code)) notFound();
  if (!(await getUser())) redirect(`/ingresar?next=${encodeURIComponent(`/reserva/${code}`)}`);

  const [ctx, bookings] = await Promise.all([getBookingContext(studio.slug), myBookings(studio.slug)]);
  const b = bookings.find((x) => x.code === code.toUpperCase());
  if (!b || !ctx) notFound();

  const tz = ctx.timezone;
  const pending = b.status === "pending_payment";
  const confirmed = b.status === "confirmed";
  const terms = confirmed ? await myBookingTerms(studio.slug, b.code) : null;
  const due = b.deposit_minor - b.credit_applied_minor;
  const explanation = closedExplanation(b);
  const devPayments = simulatedPaymentsEnabled(); // nunca en producción (Sprint 10 · §7)
  const onlinePayments = Boolean(paymentsConfig());
  // Volver de Mercado Pago no confirma nada: solo muestra "verificando" mientras la base
  // no reciba el pago verificado. Lo que diga la URL se usa solo para elegir el mensaje.
  const returned = q.pago === "volvio";
  const rejectedOnReturn = returned && (q.status === "rejected" || q.collection_status === "rejected");

  const supabase = await serverSupabase();
  const [{ data: payData }, { data: optData }, { data: trData }] = await Promise.all([
    supabase.rpc("get_my_booking_payment", { p_slug: studio.slug, p_code: b.code }),
    supabase.rpc("get_payment_options", { p_slug: studio.slug }),
    supabase.rpc("my_transfer", { p_slug: studio.slug, p_kind: "booking", p_code: b.code }),
  ]);
  const payment = ((payData ?? []) as MyPayment[])[0];
  const refund = payment && payment.refund_status ? payment : null;
  // Transferencia (Sprint 9): con un comprobante subido, el cliente ve "Verificando" y no
  // hay otro medio ni "liberar". "Sin verificar": venció a la hora del turno sin confirmar.
  const transfer = (trData ?? null) as ClientTransfer | null;
  const options = { ...((optData ?? { mercadopago: false, transfer: false }) as PaymentOptions) };
  options.mercadopago = options.mercadopago && onlinePayments;
  const verifying = transfer?.status === "verifying";
  const awaitingTransfer = transfer?.status === "awaiting_receipt" && pending;
  const submitted = verifying || (awaitingTransfer && Boolean(transfer?.submitted_at));
  const unverified = verifying && b.status === "expired";
  const whatsapp = contactItems(studio.contact).find((c) => c.key === "whatsapp")?.href;
  const statusLabel = verifying ? "Verificando transferencia"
    : awaitingTransfer && transfer?.resubmit_reason ? "Esperando otro comprobante" : STATUS[b.status];
  const mpButton = (
    <PayDepositButton
      code={b.code}
      action={payDepositAction}
      label={`${returned && !rejectedOnReturn ? "Volver a Mercado Pago" : "Pagar seña"} ${formatMoney(due, b.currency)} con Mercado Pago`}
    />
  );

  return (
    <BookingShell studio={studio} title={verifying ? "Verificando tu transferencia" : pending ? "¡Te guardamos el horario!" : `Turno ${STATUS[b.status].toLowerCase()}`}>
      <section aria-label="Tu reserva" className="flex flex-col gap-3 glass rounded-[1.1rem] p-5 text-card-foreground">
        <p className="text-sm text-muted-foreground">
          Código <span className="font-mono text-base font-semibold text-card-foreground">{b.code}</span>
        </p>
        <div className="flex flex-col">
          <span className="text-lg font-semibold">{b.service_name}</span>
          <span>con {b.professional_name}</span>
        </div>
        <p>
          {formatDateTimeLong(b.starts_at, tz)} ({timezoneLabel(tz)}) · {formatDuration(b.duration_minutes)}
        </p>
        <dl className="grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-x-4 gap-y-1.5 border-t pt-3 [&>dd]:text-right [&>dd]:break-words">
          <dt>Estado</dt>
          <dd className="text-right font-medium">{statusLabel}</dd>
          <dt>Precio total{b.price_is_from ? " (desde)" : ""}</dt>
          <dd className="text-right">{formatMoney(b.price_minor, b.currency)}</dd>
          <dt>Seña</dt>
          <dd className="text-right">
            {b.deposit_status === "not_required" ? "No pide seña" : (
              <>
                {formatMoney(b.deposit_minor, b.currency)}
                {b.deposit_status !== "pending" ? " · pagada" : ""}
              </>
            )}
          </dd>
          {b.credit_applied_minor > 0 && (
            <>
              <dt className="text-muted-foreground">Cubierto con tu saldo a favor</dt>
              <dd className="text-right text-muted-foreground">{formatMoney(b.credit_applied_minor, b.currency)}</dd>
            </>
          )}
        </dl>
        {b.rescheduled_from_code && (
          <p className="text-sm text-muted-foreground">
            Este turno reemplaza al <Link href={`/reserva/${b.rescheduled_from_code}`} className="underline underline-offset-4">{b.rescheduled_from_code}</Link>.
          </p>
        )}
      </section>

      {transfer && (verifying || awaitingTransfer || transfer.status === "rejected" || transfer.status === "confirmed") && (
        <TransferPanel t={transfer} kind="booking" code={b.code} timezone={tz} whatsapp={whatsapp} active={pending}
          unverified={unverified} mp={options.mercadopago ? mpButton : undefined} />
      )}

      {pending && b.hold_expires_at && !verifying && !awaitingTransfer && (
        <section aria-labelledby="pago" className="glass flex flex-col gap-3 rounded-[1.25rem] !border-[#d7baaa]/70 p-5 text-card-foreground">
          <h2 id="pago" className="font-semibold">Pagá la seña para confirmar</h2>
          {b.credit_applied_minor > 0 && (
            <div className="flex flex-col gap-1 rounded-2xl border border-[#d4b59d] bg-status-pending/15 p-4">
              <p className="flex items-baseline justify-between gap-3">
                <span className="text-lg font-semibold text-foreground">Te falta pagar</span>
                <span className="text-2xl font-semibold text-foreground tabular-nums">{formatMoney(due, b.currency)}</span>
              </p>
              <p className="text-sm text-muted-foreground">
                Seña {formatMoney(b.deposit_minor, b.currency)} · ya cubriste {formatMoney(b.credit_applied_minor, b.currency)} con tu saldo a favor.
              </p>
            </div>
          )}
          <p className="text-sm">
            Tenés hasta las {formatTime(b.hold_expires_at, tz)} (quedan <Countdown until={b.hold_expires_at} />). Si no se paga,
            el horario se libera solo.
          </p>
          {returned && !rejectedOnReturn && <PaymentWatcher />}
          {rejectedOnReturn && (
            <p role="alert" className="text-sm font-medium text-destructive">
              El pago no se aprobó. Podés intentar de nuevo con otra tarjeta o medio de pago.
            </p>
          )}
          {options.mercadopago || options.transfer ? (
            <PayChoice options={options} kind="booking" code={b.code} mp={mpButton} />
          ) : (
            <p className="text-sm text-muted-foreground">
              El pago online no está disponible en este momento. La barbería te va a contactar para coordinar la seña.
            </p>
          )}
          {devPayments && (
            <form action={simulatePaymentAction}>
              <input type="hidden" name="code" value={b.code} />
              <Button type="submit" className="h-auto min-h-11 w-full py-2 whitespace-normal">
                Simular pago aprobado (solo desarrollo)
              </Button>
            </form>
          )}
          <form action={releaseBookingAction}>
            <input type="hidden" name="code" value={b.code} />
            <Button type="submit" variant="outline" className="h-11 w-full">
              No voy a ir: liberar el horario
            </Button>
          </form>
        </section>
      )}

      {awaitingTransfer && !submitted && (
        <form action={releaseBookingAction}>
          <input type="hidden" name="code" value={b.code} />
          <Button type="submit" variant="outline" className="h-11 w-full">
            No voy a ir: liberar el horario
          </Button>
        </form>
      )}

      {refund && (
        <section aria-label="Devolución" className="flex flex-col gap-1 glass rounded-[1.1rem] p-5 text-sm text-card-foreground">
          <p className="font-semibold">
            {refund.refund_status === "done"
              ? `Te devolvimos ${formatMoney(refund.amount_minor, refund.currency)}`
              : `Estamos devolviéndote ${formatMoney(refund.amount_minor, refund.currency)}`}
          </p>
          <p>{REFUND_WHY[refund.refund_reason ?? ""] ?? "Recibimos un pago que no se pudo aplicar a esta reserva."}</p>
          <p className="text-muted-foreground">
            La devolución vuelve al mismo medio de pago. Según tu banco o tarjeta, puede tardar unos días en verse.
          </p>
        </section>
      )}

      {explanation && !unverified && (
        <section aria-label="Qué pasó con tu turno" className="glass flex flex-col gap-2 rounded-[1.1rem] p-5 text-card-foreground">
          <p>{explanation}</p>
          {b.rescheduled_to_code && (
            <Link href={`/reserva/${b.rescheduled_to_code}`} className={buttonVariants({ variant: "outline", className: "h-11" })}>
              Ver el turno nuevo
            </Link>
          )}
        </section>
      )}

      {confirmed && terms && terms.can_cancel && (
        <section aria-labelledby="cambios" className="glass flex flex-col gap-3 rounded-[1.1rem] p-5 text-card-foreground">
          <h2 id="cambios" className="font-semibold">Cambios y cancelación</h2>
          <p className="text-sm">{deadlineNotice(terms, tz)} ({timezoneLabel(tz)})</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            {terms.can_reschedule_online ? (
              <Link href={`/reserva/${b.code}/cambiar`} className={buttonVariants({ className: "h-11 sm:flex-1" })}>
                Cambiar día u horario
              </Link>
            ) : (
              <p className="flex-1 text-sm text-muted-foreground">Este turno ya se cambió una vez: para cambiarlo de nuevo, escribile a la barbería.</p>
            )}
            <Link href={`/reserva/${b.code}/cancelar`} className={buttonVariants({ variant: "outline", className: "h-11 sm:flex-1" })}>
              Cancelar turno
            </Link>
          </div>
        </section>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Link href="/mis-turnos" className={buttonVariants({ variant: "outline", className: "h-11 sm:flex-1" })}>Mis turnos</Link>
        {(b.status === "expired" || b.status === "cancelled") && (
          <Link href="/reservar" className={buttonVariants({ className: "h-11 sm:flex-1" })}>Reservar otro horario</Link>
        )}
      </div>
    </BookingShell>
  );
}
