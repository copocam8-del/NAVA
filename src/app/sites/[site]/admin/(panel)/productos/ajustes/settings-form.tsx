"use client";

import { useActionState, useState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form/form";
import { formatMoney, minorToInput, parseMoneyToMinor } from "@/lib/money";
import type { ShopSettings } from "@/lib/shop-panel";
import { saveShopSettingsAction, type ShopFormState } from "../actions";

export function ShopSettingsForm({ s, currency, paymentsConnected }: { s: ShopSettings; currency: string; paymentsConnected: boolean }) {
  const [state, action] = useActionState<ShopFormState, FormData>(saveShopSettingsAction, undefined);
  const [shipping, setShipping] = useState(s.shipping_enabled);
  const [cost, setCost] = useState(minorToInput(s.shipping_cost_minor));
  const [free, setFree] = useState(s.free_shipping_from_minor ? minorToInput(s.free_shipping_from_minor) : "");
  const pc = cost ? parseMoneyToMinor(cost) : null;
  const pf = free ? parseMoneyToMinor(free) : null;
  const box = "flex min-h-11 items-start gap-3 text-sm text-foreground";
  return (
    <form action={action} className="flex flex-col gap-6">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Tienda online</legend>
        <label className={box}>
          <input type="checkbox" name="shop_enabled" defaultChecked={s.shop_enabled} disabled={!paymentsConnected && !s.shop_enabled} className="mt-0.5 size-5" />
          <span>Prendida: el cliente ve «Tienda» y «Mis compras» y puede comprar (si hay al menos un producto visible).</span>
        </label>
        {!paymentsConnected && (
          <p className="text-sm text-muted-foreground">Para prenderla, primero elegí cómo cobrar en «Medios de pago»: Mercado Pago o transferencia (las compras se pagan online).</p>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Formas de entrega</legend>
        <label className={box}>
          <input type="checkbox" name="pickup_studio_enabled" defaultChecked={s.pickup_studio_enabled} className="mt-0.5 size-5" />
          Retiro en la barbería (sin costo)
        </label>
        <label className={box}>
          <input type="checkbox" name="pickup_appointment_enabled" defaultChecked={s.pickup_appointment_enabled} className="mt-0.5 size-5" />
          <span>Retiro en el próximo turno (sin costo). Solo aparece si el cliente tiene un turno confirmado.</span>
        </label>
        <label className={box}>
          <input type="checkbox" name="shipping_enabled" checked={shipping} onChange={(e) => setShipping(e.target.checked)} className="mt-0.5 size-5" />
          Envío a domicilio
        </label>
      </fieldset>

      <Field label="Texto del retiro (opcional)" name="pickup_text" defaultValue={s.pickup_text ?? ""} maxLength={200}
        hint="Por ejemplo: Retirá de lunes a viernes de 10 a 19 h." />

      {shipping && (
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-1 text-sm font-medium">Envío</legend>
          <Field label="Costo del envío" name="shipping_cost" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)}
            hint={pc?.ok ? `El cliente paga ${formatMoney(pc.minor, currency)}` : pc ? pc.error : "Vacío = envío sin costo"} />
          <Field label="Envío gratis desde (opcional)" name="free_shipping_from" inputMode="decimal" value={free} onChange={(e) => setFree(e.target.value)}
            hint={pf?.ok ? `Compras de ${formatMoney(pf.minor, currency)} o más no pagan envío` : pf ? pf.error : "Vacío = siempre se cobra el envío"} />
          <Field label="Zona y demora" name="shipping_zone_text" defaultValue={s.shipping_zone_text ?? ""} maxLength={200}
            hint="Por ejemplo: CABA y GBA, de 2 a 4 días hábiles." />
        </fieldset>
      )}
      {!shipping && (
        <>
          <input type="hidden" name="shipping_cost" value={cost} />
          <input type="hidden" name="free_shipping_from" value={free} />
          <input type="hidden" name="shipping_zone_text" value={s.shipping_zone_text ?? ""} />
        </>
      )}

      <p className="text-sm text-muted-foreground">
        Mientras el cliente paga, los productos quedan reservados {s.order_hold_minutes} minutos. Si no paga, vuelven a la tienda solos.
      </p>
      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…">Guardar ajustes</SubmitButton>
    </form>
  );
}
