"use client";

import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form/form";
import { advanceOrderAction, cancelOrderAction, type OrderFormState } from "./actions";

/** El botón grande con el próximo paso del pedido (al enviar: correo y código opcionales). */
export function AdvanceOrderForm({ id, to, label }: { id: string; to: string; label: string }) {
  const [state, action] = useActionState<OrderFormState, FormData>(advanceOrderAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="to" value={to} />
      {to === "shipped" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Correo o mensajería (opcional)" name="carrier" maxLength={40} placeholder="Andreani, moto…" />
          <Field label="Código de seguimiento (opcional)" name="tracking" maxLength={40} />
        </div>
      )}
      <SubmitButton pendingText="Guardando…">{label}</SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}

/** Pasos que se pueden saltear (por ejemplo, entregado en el momento). */
export function SkipToDeliveredForm({ id }: { id: string }) {
  const [state, action] = useActionState<OrderFormState, FormData>(advanceOrderAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="to" value="delivered" />
      <SubmitButton variant="outline" pendingText="Guardando…">Ya se lo llevó: marcar entregado</SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}

/** Cancelar y devolver (motivo obligatorio y confirmación). */
export function CancelOrderForm({ id, amount }: { id: string; amount: string }) {
  const [state, action] = useActionState<OrderFormState, FormData>(cancelOrderAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <Field label="Motivo (la clienta lo ve)" name="reason" required minLength={3} maxLength={200} />
      <label className="flex min-h-11 items-start gap-3 text-sm text-foreground">
        <input type="checkbox" name="confirm" required className="mt-0.5 size-5" />
        Entiendo que se le devuelven {amount} a la clienta y las unidades vuelven al stock.
      </label>
      <SubmitButton variant="destructive" pendingText="Cancelando…">Cancelar pedido y devolver</SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}
