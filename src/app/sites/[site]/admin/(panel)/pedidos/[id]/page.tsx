import { MessageCircle } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GlassCard, StatusPill } from "@/components/cleo/ui";
import { Badge, PageHeader } from "@/components/panel/panel-ui";
import { buttonVariants } from "@/components/ui/button";
import { whatsappLink } from "@/lib/agenda-layout";
import { can, requirePermission } from "@/lib/auth";
import { formatDateTimeLong } from "@/lib/booking-format";
import { catalogPhotoUrl } from "@/lib/catalog-photo";
import { formatMoney } from "@/lib/money";
import { OUTCOME_LABEL, STATUS_LABEL } from "@/lib/payment-labels";
import { loadOrder, loadShopSettings } from "@/lib/shop-panel";
import { transferStates } from "@/lib/transfer-data";
import { addressLine, DELIVERY_LABEL, nextOrderStep, ORDER_STATUS, orderTone, orderWhatsAppMessage } from "@/lib/shop-labels";
import { AdvanceOrderForm, CancelOrderForm, SkipToDeliveredForm } from "../order-forms";

export const metadata: Metadata = { title: "Pedido" };

const EVENT_LABEL: Record<string, string> = {
  created: "Pedido creado (esperando pago)", paid: "Pagado", late_paid: "Pagado (pago tardío)", preparing: "En preparación",
  ready: "Listo para retirar", shipped: "Enviado", delivered: "Entregado", cancelled: "Cancelado", expired: "Venció sin pagarse",
  released: "La clienta lo liberó", refund_requested: "Devolución pedida", refunded: "Devolución hecha",
  appointment_moved: "El turno se reprogramó: el retiro lo sigue", pickup_coordination: "El turno se canceló: coordinar el retiro",
  payment_review: "Pago a revisar",
};

export default async function OrderDetailPage({ params }: PageProps<"/sites/[site]/admin/pedidos/[id]">) {
  const { site, id } = await params;
  const ctx = await requirePermission(site, "shop.orders", `/admin/pedidos/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [data, settings, transfers] = await Promise.all([loadOrder(ctx, id), loadShopSettings(ctx), transferStates(ctx, [], [id])]);
  const tr = transfers.get(id);
  if (!data) notFound();
  const { order: o, items, events, client, clientName, appointment, payments } = data;
  const tz = ctx.studio.timezone;
  const next = nextOrderStep(o.status, o.delivery_method);
  const open = ["paid", "preparing", "ready_for_pickup", "shipped"].includes(o.status);
  const firstName = clientName?.split(" ")[0] ?? null;
  const wa = whatsappLink(o.contact_phone, orderWhatsAppMessage({
    code: o.code, status: o.status, studioName: ctx.studio.name, firstName, carrier: o.carrier, tracking: o.tracking_code,
    pickupText: o.delivery_method !== "shipping" ? (settings?.pickup_text ?? null) : null,
  }));

  return (
    <>
      <PageHeader title={`Pedido #${o.code}`} description={clientName ?? undefined} />
      <Link href="/admin/pedidos" className="text-sm text-foreground underline underline-offset-4">← Volver a pedidos</Link>

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <div className="flex flex-col gap-5">
          <GlassCard title="Lo que compró" headerRight={<StatusPill status={orderTone(o.status)}>{ORDER_STATUS[o.status]}</StatusPill>}>
            <ul className="flex flex-col gap-3">
              {items.map((it) => {
                const photo = catalogPhotoUrl(it.photo_path);
                return (
                  <li key={it.id} className="flex items-center gap-3">
                    {photo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={photo} alt="" className="size-14 shrink-0 rounded-xl object-cover" />
                    ) : <span aria-hidden className="size-14 shrink-0 rounded-xl bg-[radial-gradient(circle_at_30%_25%,#3a2e2a,#171213)]" />}
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="font-medium text-foreground">{it.quantity} × {it.product_name}</span>
                      {it.variant_label && <span className="text-sm text-muted-foreground">{it.variant_label}</span>}
                    </span>
                    <span className="tabular-nums text-foreground">{formatMoney(it.line_total_minor, o.currency)}</span>
                  </li>
                );
              })}
            </ul>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-border pt-3 text-foreground">
              <dt>Subtotal</dt><dd className="text-right tabular-nums">{formatMoney(o.subtotal_minor, o.currency)}</dd>
              {o.delivery_method === "shipping" && (<><dt>Envío</dt><dd className="text-right tabular-nums">{formatMoney(o.shipping_minor, o.currency)}</dd></>)}
              <dt className="font-semibold">Total</dt><dd className="text-right font-semibold tabular-nums">{formatMoney(o.total_minor, o.currency)}</dd>
            </dl>
          </GlassCard>

          {open && next && (
            <GlassCard title="Próximo paso">
              <AdvanceOrderForm key={o.status} id={o.id} to={next.to} label={next.label} />
              {next.to !== "delivered" && <SkipToDeliveredForm id={o.id} />}
            </GlassCard>
          )}
          {o.status === "pending_payment" && tr?.status === "verifying" && (
            <p className="glass flex flex-wrap items-center gap-2 rounded-[1.1rem] !border-[#d4b59d]/70 p-4 text-sm text-foreground">
              La clienta pagó por transferencia y mandó el comprobante: las unidades quedan reservadas hasta que se verifique.
              {(can(ctx, "cash.read") || can(ctx, "payments.verify")) && (
                <Link href={`/admin/caja/transferencias/${tr.transfer_id}`} className="font-medium underline underline-offset-4">Verificar la transferencia</Link>
              )}
            </p>
          )}
          {o.status === "pending_payment" && tr?.status !== "verifying" && (
            <p className="glass rounded-[1.1rem] p-4 text-sm text-foreground">
              Esperando el pago de la clienta (hasta las {formatDateTimeLong(o.expires_at, tz)}). Si no paga, vence solo y las unidades vuelven al stock.
            </p>
          )}
          {o.status === "cancelled" && (
            <p className="glass rounded-[1.1rem] p-4 text-sm text-foreground">
              Cancelado {o.cancelled_by === "studio" ? "por el estudio" : o.cancelled_by === "system" ? "porque pagó cuando ya no había stock" : ""}.
              {o.cancel_reason ? ` Motivo: ${o.cancel_reason}.` : ""}
              {o.payment_status === "refund_pending" ? (tr?.refund_status === "pending" ? " Pagó por transferencia: hay que devolverle la plata desde el banco (Caja → Transferencias)." : " Devolución en curso.") : o.payment_status === "refunded" ? " Dinero devuelto." : ""}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-5">
          <GlassCard title="Entrega">
            <p className="font-medium text-foreground">{DELIVERY_LABEL[o.delivery_method]}</p>
            {o.needs_pickup_coordination && open && <Badge tone="warn">Coordinar retiro: el turno se canceló</Badge>}
            {o.delivery_method === "shipping" && <p className="text-foreground">{addressLine(o.shipping_address)}</p>}
            {o.shipping_address?.notes && <p className="text-sm text-muted-foreground">Indicaciones: {o.shipping_address.notes}</p>}
            {appointment && (
              <p className="text-foreground">
                En el turno de {appointment.service_name} con {appointment.professional_name}:{" "}
                <Link href={`/admin/turnos/${appointment.id}`} className="underline underline-offset-4">{formatDateTimeLong(appointment.starts_at, tz)}</Link>
              </p>
            )}
            {(o.carrier || o.tracking_code) && (
              <p className="text-sm text-foreground">Envío: {[o.carrier, o.tracking_code && `código ${o.tracking_code}`].filter(Boolean).join(" · ")}</p>
            )}
          </GlassCard>

          <GlassCard title="Clienta">
            <p className="text-foreground">
              {client && can(ctx, "clients.read")
                ? <Link href={`/admin/clientas/${client.id}`} className="underline underline-offset-4">{client.full_name}</Link>
                : clientName}
            </p>
            <p className="text-sm text-muted-foreground">Teléfono: {o.contact_phone}</p>
            {wa && (
              <a href={wa} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline", className: "h-11 gap-2" })}>
                <MessageCircle aria-hidden className="size-4" /> Avisar por WhatsApp
              </a>
            )}
          </GlassCard>

          {can(ctx, "cash.read") && payments.length > 0 && (
            <GlassCard title="Pago">
              <ul className="flex flex-col gap-2 text-sm text-foreground">
                {payments.map((p) => (
                  <li key={p.id} className="flex flex-col">
                    <span>{formatMoney(p.amount_minor, p.currency)} · {STATUS_LABEL[p.status] ?? p.status}{p.outcome ? ` · ${OUTCOME_LABEL[p.outcome] ?? p.outcome}` : ""}</span>
                    <span className="text-muted-foreground">
                      Mercado Pago {p.provider_payment_id}
                      {p.fee_minor != null && ` · comisión ${formatMoney(p.fee_minor, p.currency)}`}
                      {p.refunded_minor > 0 && ` · devuelto ${formatMoney(p.refunded_minor, p.currency)}`}
                    </span>
                  </li>
                ))}
              </ul>
            </GlassCard>
          )}

          <GlassCard title="Historial">
            <ol className="flex flex-col gap-2 text-sm">
              {events.map((e) => (
                <li key={e.id} className="flex flex-col">
                  <span className="text-foreground">{EVENT_LABEL[e.kind] ?? e.kind}{e.via === "panel" ? " · desde el panel" : e.via === "site" ? " · desde el sitio" : ""}</span>
                  <span className="text-muted-foreground">{formatDateTimeLong(e.created_at, tz)}</span>
                </li>
              ))}
            </ol>
          </GlassCard>
        </div>
      </div>

      {open && can(ctx, "cash.manage") && (
        <details className="glass rounded-[1.1rem] !border-[#8d4d49]/70 p-5">
          <summary className="cursor-pointer font-medium text-card-foreground">Cancelar el pedido</summary>
          <div className="mt-4">
            <CancelOrderForm id={o.id} amount={formatMoney(o.total_minor, o.currency)} />
          </div>
        </details>
      )}
    </>
  );
}
