"use client";

import { Minus, Package, Plus, ShoppingBag, Store, Trash2, Truck, X } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { cn } from "cn";
import { useCart, writeCart } from "@/components/shop/cart-store";
import { Field, FormMessage, SubmitButton } from "@/components/form/form";
import { buttonVariants } from "@/components/ui/button";
import { setQuantity } from "@/lib/cart";
import { formatDateTimeLong } from "@/lib/booking-format";
import { formatMoney } from "@/lib/money";
import { DELIVERY_LABEL, type DeliveryMethod } from "@/lib/shop-labels";
import type { Quote } from "@/lib/shop-data";
import { createOrderAction, quoteCartAction, type OrderState } from "@/app/sites/[site]/tienda/actions";

// Conexión: sin conexión no se paga (PWA, regla 3).
function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => { window.removeEventListener("online", cb); window.removeEventListener("offline", cb); };
}

const ICON: Record<DeliveryMethod, typeof Store> = { pickup_studio: Store, pickup_appointment: Package, shipping: Truck };

/**
 * "Tu carrito" como la referencia. El carrito está en el navegador; cada cambio pide la
 * cotización a la base (precios, stock, envío y total). Al pagar se manda el total que
 * se mostró: si la base calcula otro, no crea nada y avisa (T9).
 */
export function CartView({ signedIn, defaultPhone, timezone }: { signedIn: boolean; defaultPhone: string; timezone: string }) {
  const [cart, setCart] = useCart();
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const [delivery, setDelivery] = useState<DeliveryMethod | null>(null);
  const [result, setResult] = useState<{ quote: Quote | null; error?: string } | null>(null);
  const [loading, startLoading] = useTransition();
  const [state, formAction] = useActionState<OrderState, FormData>(createOrderAction, undefined);

  const key = JSON.stringify(cart) + "|" + (delivery ?? "");
  useEffect(() => {
    if (cart.length === 0) return;
    startLoading(async () => {
      const r = await quoteCartAction(cart, delivery);
      setResult(r);
      // Si la forma elegida ya no está, o no hay ninguna elegida y hay una sola, se ajusta.
      const opts = r.quote?.delivery_options ?? [];
      if (delivery && !opts.some((o) => o.method === delivery)) setDelivery(null);
      if (!delivery && opts.length === 1) setDelivery(opts[0].method);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (cart.length === 0) {
    return (
      <div className="glass flex flex-col items-start gap-3 rounded-[1.1rem] p-5">
        <ShoppingBag aria-hidden strokeWidth={1.3} className="size-10 text-gold" />
        <p className="text-foreground">Tu carrito está vacío.</p>
        <Link href="/tienda" className={buttonVariants({ className: "h-11" })}>Ir a la tienda</Link>
      </div>
    );
  }

  const quote = result?.quote ?? null;
  const currency = quote?.currency ?? "ARS";
  const problems = quote?.problems ?? [];
  const blocking = problems.length > 0;

  return (
    <div className="flex flex-col gap-4">
      {result?.error && <FormMessage state={{ error: result.error }} />}

      <ul aria-label="Productos" aria-busy={loading} className="flex flex-col gap-3">
        {cart.map((line) => {
          const q = quote?.lines.find((l) => l.variant_id === line.variant_id);
          const max = Math.max(1, Math.min(10, q?.max_quantity ?? 10));
          return (
            <li key={line.variant_id} className="glass relative flex gap-3 rounded-[1.1rem] p-3 pr-12">
              <span className="relative size-20 shrink-0 overflow-hidden rounded-xl bg-[radial-gradient(circle_at_30%_25%,#3a2e2a,#171213)]">
                {q?.photo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={q.photo_url} alt="" className="size-full object-cover" />
                ) : <ShoppingBag aria-hidden strokeWidth={1} className="absolute inset-0 m-auto size-8 text-gold/70" />}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                {q ? (
                  <Link href={`/tienda/${q.slug}`} className="leading-snug font-medium text-foreground">{q.product_name}</Link>
                ) : <span className="text-muted-foreground">{loading ? "Cargando…" : "Producto no disponible"}</span>}
                {q?.variant_label && <span className="text-sm text-muted-foreground">{q.variant_label}</span>}
                {q && <span className="text-sm text-foreground tabular-nums">{formatMoney(q.unit_price_minor, currency)}</span>}
                {q?.problem && (
                  <span role="alert" className="text-sm font-medium text-destructive">
                    {q.problem === "unavailable" ? "Ya no queda: quitalo para seguir." : `Solo quedan ${q.max_quantity}.`}
                  </span>
                )}
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1 rounded-full border border-[#4a3f3c] bg-[#1a1516]/85">
                    <button type="button" aria-label="Una menos" disabled={line.quantity <= 1}
                      onClick={() => setCart(setQuantity(cart, line.variant_id, line.quantity - 1))}
                      className="flex size-11 items-center justify-center rounded-full disabled:opacity-40">
                      <Minus aria-hidden className="size-4" />
                    </button>
                    <span className="w-6 text-center tabular-nums">{line.quantity}</span>
                    <button type="button" aria-label="Una más" disabled={line.quantity >= max}
                      onClick={() => setCart(setQuantity(cart, line.variant_id, line.quantity + 1))}
                      className="flex size-11 items-center justify-center rounded-full disabled:opacity-40">
                      <Plus aria-hidden className="size-4" />
                    </button>
                  </div>
                  {q && <span className="font-semibold text-foreground tabular-nums">{formatMoney(q.line_total_minor, currency)}</span>}
                </div>
              </div>
              <button type="button" aria-label={`Quitar ${q?.product_name ?? "producto"}`}
                onClick={() => setCart(setQuantity(cart, line.variant_id, 0))}
                className="absolute top-1 right-1 flex size-11 items-center justify-center rounded-full text-foreground/80 hover:text-foreground">
                <X aria-hidden className="size-5" />
              </button>
            </li>
          );
        })}
      </ul>

      {quote && quote.delivery_options.length > 0 && (
        <fieldset className="glass flex flex-col gap-2 rounded-[1.1rem] p-4">
          <legend className="sr-only">Entrega</legend>
          <p className="mb-1 font-medium text-foreground">¿Cómo lo recibís?</p>
          {quote.delivery_options.map((o) => {
            const Icon = ICON[o.method];
            return (
              <label key={o.method} className={cn("flex min-h-14 cursor-pointer items-start gap-3 rounded-2xl border p-3",
                delivery === o.method ? "border-[#d4b59d] bg-status-pending/10" : "border-[#4a3f3c]")}>
                <input type="radio" name="delivery-choice" value={o.method} checked={delivery === o.method}
                  onChange={() => setDelivery(o.method)} className="mt-1 size-5" />
                <Icon aria-hidden strokeWidth={1.4} className="mt-0.5 size-5 shrink-0 text-gold" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-2 text-foreground">
                    {DELIVERY_LABEL[o.method]}
                    <span className="tabular-nums">{o.cost_minor > 0 ? formatMoney(o.cost_minor, currency) : "Sin costo"}</span>
                  </span>
                  {o.appointment && (
                    <span className="text-sm text-muted-foreground">
                      En tu turno de {o.appointment.service_name}: {formatDateTimeLong(o.appointment.starts_at, timezone)}
                    </span>
                  )}
                  {o.text && <span className="text-sm text-muted-foreground">{o.text}</span>}
                  {o.method === "shipping" && o.free_from_minor != null && o.cost_minor > 0 && (
                    <span className="text-sm text-muted-foreground">Gratis desde {formatMoney(o.free_from_minor, currency)}</span>
                  )}
                </span>
              </label>
            );
          })}
        </fieldset>
      )}

      {quote && (
        <dl aria-live="polite" className="glass grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 rounded-[1.1rem] p-5 text-foreground">
          <dt>Subtotal</dt><dd className="text-right tabular-nums">{formatMoney(quote.subtotal_minor, currency)}</dd>
          <dt>Envío</dt>
          <dd className="text-right tabular-nums">
            {delivery === "shipping" ? (quote.shipping_minor > 0 ? formatMoney(quote.shipping_minor, currency) : "Gratis") : delivery ? "Sin costo" : "—"}
          </dd>
          <div aria-hidden className="col-span-2 mt-1 border-t border-border" />
          <dt className="pt-1 text-lg font-semibold">Total</dt>
          <dd className="pt-1 text-right text-lg font-semibold tabular-nums">{formatMoney(quote.total_minor, currency)}</dd>
        </dl>
      )}
      {problems.length > 0 && (
        <ul role="alert" className="flex flex-col gap-1 rounded-2xl border border-[#8d4d49] bg-status-cancel/70 p-3.5 text-sm text-status-cancel-foreground">
          {problems.map((p, i) => <li key={i}>{p.message}</li>)}
        </ul>
      )}

      {!signedIn ? (
        <Link href="/ingresar?next=%2Ftienda%2Fcarrito" className={buttonVariants({ size: "lg", className: "h-12 w-full text-base" })}>
          Ingresá para comprar
        </Link>
      ) : quote && (
        <form action={formAction} className="glass flex flex-col gap-4 rounded-[1.1rem] p-5">
          <h2 className="font-medium text-foreground">Tus datos</h2>
          <input type="hidden" name="cart" value={JSON.stringify(cart)} />
          <input type="hidden" name="delivery" value={delivery ?? ""} />
          <input type="hidden" name="expected_total" value={quote.total_minor} />
          <Field label="Tu teléfono (WhatsApp)" name="phone" type="tel" autoComplete="tel" required defaultValue={defaultPhone}
            hint="Para que la barbería te avise cuando tu pedido esté listo." />
          {delivery === "shipping" && (
            <>
              <Field label="Calle y número" name="street" autoComplete="address-line1" required maxLength={100} />
              <Field label="Piso / depto (opcional)" name="floor" autoComplete="address-line2" maxLength={20} />
              <Field label="Localidad" name="city" autoComplete="address-level2" required maxLength={60} />
              <Field label="Provincia" name="province" autoComplete="address-level1" required maxLength={60} />
              <Field label="Código postal" name="postal_code" autoComplete="postal-code" required maxLength={10} />
              <Field label="Indicaciones (opcional)" name="notes" maxLength={200} />
            </>
          )}
          <p className="text-sm text-muted-foreground">
            Al tocar Pagar te guardamos los productos por {quote.hold_minutes} minutos mientras pagás.
          </p>
          <FormMessage state={state} />
          {!online && <p role="alert" className="text-sm font-medium text-destructive">Necesitás conexión para pagar.</p>}
          {!delivery && <p className="text-sm text-muted-foreground">Elegí cómo querés recibir tu pedido.</p>}
          <fieldset disabled={!online || !delivery || blocking || loading} className="contents">
            <SubmitButton pendingText="Creando tu pedido…">{`Pagar ${formatMoney(quote.total_minor, currency)}`}</SubmitButton>
          </fieldset>
        </form>
      )}

      <button type="button" onClick={() => writeCart([])}
        className="flex min-h-11 items-center justify-center gap-2 self-center text-sm text-foreground/80 underline underline-offset-4">
        <Trash2 aria-hidden className="size-4" /> Vaciar carrito
      </button>
    </div>
  );
}
