import type { Metadata } from "next";
import { simulatedPaymentsEnabled } from "@/lib/app-env";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { StatusPill } from "@/components/cleo/ui";
import { ClearCart } from "@/components/shop/cart-store";
import { OrderTracking } from "@/components/shop/order-tracking";
import { Countdown } from "@/components/site/countdown";
import { PayDepositButton, PaymentWatcher } from "@/components/site/payment";
import { BookingShell } from "@/components/site/booking-shell";
import { PayChoice, TransferPanel, type ClientTransfer, type PaymentOptions } from "@/components/site/transfer-panel";
import { Button, buttonVariants } from "@/components/ui/button";
import { getUser } from "@/lib/auth";
import { formatDateTimeLong, formatTime, timezoneLabel } from "@/lib/booking-format";
import { contactItems } from "@/lib/contact";
import { formatMoney } from "@/lib/money";
import { paymentsConfig } from "@/lib/payments/config";
import { myOrder, photoUrl } from "@/lib/shop-data";
import { addressLine, DELIVERY_LABEL, ORDER_STATUS, orderTone, trackingSteps } from "@/lib/shop-labels";
import { getStudio } from "@/lib/studio";
import { serverSupabase } from "@/lib/supabase/server";
import { payOrderAction, releaseOrderAction, simulateOrderPaymentAction } from "../../tienda/actions";

export const metadata: Metadata = { title: "Tu pedido", robots: { index: false } };

/**
 * Estado de un pedido del cliente. Volver de Mercado Pago no confirma nada: la
 * página lee el estado de la base y, mientras no llegue el pago verificado, muestra
 * "verificando".
 */
export default async function OrderPage({ params, searchParams }: PageProps<"/sites/[site]/compras/[code]">) {
  const { site, code } = await params;
  const q = await searchParams;
  const studio = await getStudio(site);
  if (!studio) notFound();
  if (!/^[2-9A-HJKMNP-Z]{6}$/i.test(code)) notFound();
  if (!(await getUser())) redirect(`/ingresar?next=${encodeURIComponent(`/compras/${code}`)}`);
  const o = await myOrder(studio.slug, code);
  if (!o) notFound();

  const tz = studio.timezone;
  const pending = o.status === "pending_payment";
  const steps = trackingSteps(o.status, o.delivery_method);
  const returned = q.pago === "volvio";
  const rejectedOnReturn = returned && (q.status === "rejected" || q.collection_status === "rejected");
  const devPayments = simulatedPaymentsEnabled(); // nunca en producción (Sprint 10 · §7)
  const whatsapp = contactItems(studio.contact).find((c) => c.key === "whatsapp");
  const active = ["paid", "preparing", "ready_for_pickup", "shipped"].includes(o.status);

  // Transferencia (Sprint 9)
  const supabase = await serverSupabase();
  const [{ data: optData }, { data: trData }] = await Promise.all([
    supabase.rpc("get_payment_options", { p_slug: studio.slug }),
    supabase.rpc("my_transfer", { p_slug: studio.slug, p_kind: "order", p_code: o.code }),
  ]);
  const transfer = (trData ?? null) as ClientTransfer | null;
  const options = { ...((optData ?? { mercadopago: false, transfer: false }) as PaymentOptions) };
  options.mercadopago = options.mercadopago && Boolean(paymentsConfig());
  const verifying = transfer?.status === "verifying";
  const awaitingTransfer = transfer?.status === "awaiting_receipt" && pending;
  const submitted = verifying || (awaitingTransfer && Boolean(transfer?.submitted_at));
  const mpButton = (
    <PayDepositButton code={o.code} action={payOrderAction}
      label={`${returned && !rejectedOnReturn ? "Volver a Mercado Pago" : "Pagar"} ${formatMoney(o.total_minor, o.currency)} con Mercado Pago`} />
  );

  return (
    <BookingShell studio={studio} title={verifying ? "Verificando tu transferencia" : pending ? "Pagá tu pedido" : `Pedido ${ORDER_STATUS[o.status].toLowerCase()}`} back="/compras">
      {(q.nuevo === "1" || returned) && <ClearCart />}

      <section aria-label="Tu pedido" className="glass flex flex-col gap-4 rounded-[1.1rem] p-5 text-card-foreground">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            Pedido <span className="font-mono text-base font-semibold text-card-foreground">#{o.code}</span>
          </p>
          <StatusPill status={orderTone(o.status)}>{verifying ? "Verificando transferencia" : ORDER_STATUS[o.status]}</StatusPill>
        </div>
        {steps && <OrderTracking steps={steps} />}
        <ul className="flex flex-col gap-3 border-t border-border pt-3">
          {o.items.map((it, i) => {
            const photo = photoUrl(it.photo_path);
            return (
              <li key={i} className="flex items-center gap-3">
                {photo && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={photo} alt="" className="size-14 shrink-0 rounded-xl object-cover" />
                )}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">{it.product_name}</span>
                  <span className="text-sm text-muted-foreground">
                    {it.variant_label ? `${it.variant_label} · ` : ""}{it.quantity} × {formatMoney(it.unit_price_minor, o.currency)}
                  </span>
                </span>
                <span className="tabular-nums">{formatMoney(it.line_total_minor, o.currency)}</span>
              </li>
            );
          })}
        </ul>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 border-t border-border pt-3">
          <dt>Subtotal</dt><dd className="text-right tabular-nums">{formatMoney(o.subtotal_minor, o.currency)}</dd>
          {o.delivery_method === "shipping" && (
            <><dt>Envío</dt><dd className="text-right tabular-nums">{o.shipping_minor > 0 ? formatMoney(o.shipping_minor, o.currency) : "Gratis"}</dd></>
          )}
          <dt className="font-semibold">Total</dt><dd className="text-right font-semibold tabular-nums">{formatMoney(o.total_minor, o.currency)}</dd>
        </dl>
      </section>

      <section aria-label="Entrega" className="glass flex flex-col gap-1 rounded-[1.1rem] p-5 text-card-foreground">
        <h2 className="font-semibold">{DELIVERY_LABEL[o.delivery_method]}</h2>
        {o.delivery_method === "shipping" && <p>{addressLine(o.shipping_address)}</p>}
        {o.delivery_method === "shipping" && o.delivery_snapshot.shipping_zone_text && (
          <p className="text-sm text-muted-foreground">{o.delivery_snapshot.shipping_zone_text}</p>
        )}
        {o.appointment && (
          <p>En tu turno de {o.appointment.service_name}: {formatDateTimeLong(o.appointment.starts_at, tz)} ({timezoneLabel(tz)}).</p>
        )}
        {o.delivery_method !== "shipping" && o.delivery_snapshot.pickup_text && (
          <p className="text-sm text-muted-foreground">{o.delivery_snapshot.pickup_text}</p>
        )}
        {o.needs_pickup_coordination && active && (
          <p className="text-sm">Tu turno se canceló: la barbería te va a escribir para coordinar el retiro.</p>
        )}
        {(o.carrier || o.tracking_code) && (
          <p className="text-sm">Envío: {[o.carrier, o.tracking_code && `código de seguimiento ${o.tracking_code}`].filter(Boolean).join(" · ")}</p>
        )}
      </section>

      {transfer && (verifying || awaitingTransfer || transfer.status === "rejected" || transfer.status === "confirmed") && (
        <TransferPanel t={transfer} kind="order" code={o.code} timezone={tz} whatsapp={whatsapp?.href} active={pending}
          mp={options.mercadopago ? mpButton : undefined} />
      )}
      {awaitingTransfer && !submitted && (
        <form action={releaseOrderAction}>
          <input type="hidden" name="code" value={o.code} />
          <Button type="submit" variant="outline" className="h-11 w-full">No lo quiero: liberar el pedido</Button>
        </form>
      )}

      {pending && !verifying && !awaitingTransfer && (
        <section aria-labelledby="pago" className="glass flex flex-col gap-3 rounded-[1.25rem] !border-[#d7baaa]/70 p-5 text-card-foreground">
          <h2 id="pago" className="font-semibold">Pagá para confirmar tu pedido</h2>
          <p className="text-sm">
            Te guardamos los productos hasta las {formatTime(o.expires_at, tz)} (quedan <Countdown until={o.expires_at} />). Si no se
            paga, vuelven a la tienda.
          </p>
          {returned && !rejectedOnReturn && <PaymentWatcher />}
          {rejectedOnReturn && (
            <p role="alert" className="text-sm font-medium text-destructive">
              El pago no se aprobó. Podés intentar de nuevo con otra tarjeta o medio de pago.
            </p>
          )}
          {options.mercadopago || options.transfer ? (
            <PayChoice options={options} kind="order" code={o.code} mp={mpButton} />
          ) : (
            <p className="text-sm text-muted-foreground">El pago online no está disponible en este momento. Escribile a la barbería.</p>
          )}
          {devPayments && (
            <form action={simulateOrderPaymentAction}>
              <input type="hidden" name="code" value={o.code} />
              <Button type="submit" className="h-auto min-h-11 w-full py-2 whitespace-normal">Simular pago aprobado (solo desarrollo)</Button>
            </form>
          )}
          <form action={releaseOrderAction}>
            <input type="hidden" name="code" value={o.code} />
            <Button type="submit" variant="outline" className="h-11 w-full">No lo quiero: liberar el pedido</Button>
          </form>
        </section>
      )}

      {o.status === "expired" && (
        <p className="glass rounded-[1.1rem] p-5 text-card-foreground">
          Este pedido venció sin pagarse y los productos volvieron a la tienda.
        </p>
      )}
      {o.status === "cancelled" && (
        <section aria-label="Pedido cancelado" className="glass flex flex-col gap-1 rounded-[1.1rem] p-5 text-card-foreground">
          <p className="font-semibold">
            {o.cancelled_by === "studio" ? "La barbería canceló tu pedido." : "Tu pedido se canceló."}
          </p>
          {o.cancel_reason && <p>{o.cancelled_by === "studio" ? `Motivo: ${o.cancel_reason}` : o.cancel_reason}</p>}
          {o.payment_status === "refund_pending" && <p>Estamos devolviéndote {formatMoney(o.total_minor, o.currency)}.</p>}
          {o.payment_status === "refunded" && <p>Te devolvimos {formatMoney(o.total_minor, o.currency)}.</p>}
          {(o.payment_status === "refund_pending" || o.payment_status === "refunded") && transfer?.status !== "confirmed" && (
            <p className="text-sm text-muted-foreground">La devolución vuelve al mismo medio de pago. Según tu banco, puede tardar unos días en verse.</p>
          )}
          {o.payment_status === "refund_pending" && transfer?.status === "confirmed" && (
            <p className="text-sm text-muted-foreground">Pagaste por transferencia: la barbería te devuelve la plata por transferencia a tu cuenta.</p>
          )}
        </section>
      )}
      {active && (
        <p className="text-sm text-muted-foreground">
          ¿Querés cancelar o cambiar algo?{" "}
          {whatsapp ? <a href={whatsapp.href} target="_blank" rel="noopener noreferrer" className="text-foreground underline underline-offset-4">Escribile a la barbería</a> : "Escribile a la barbería"}.
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Link href="/compras" className={buttonVariants({ variant: "outline", className: "h-11 sm:flex-1" })}>Mis compras</Link>
        <Link href="/tienda" className={buttonVariants({ variant: "outline", className: "h-11 sm:flex-1" })}>Seguir comprando</Link>
      </div>
    </BookingShell>
  );
}
