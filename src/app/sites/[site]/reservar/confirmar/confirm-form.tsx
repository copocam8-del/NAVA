"use client";

import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form/form";
import { Label } from "@/components/ui/label";
import { createBookingAction, type BookingState } from "../actions";

export function ConfirmForm({
  serviceId,
  pro,
  startsAt,
  policyVersion,
  phone,
  depositLabel,
  coveredByCredit = false,
  noDeposit = false,
  expectedTotal,
}: {
  serviceId: string;
  pro: string;
  startsAt: string;
  policyVersion: number;
  phone: string;
  depositLabel: string;
  coveredByCredit?: boolean;
  /** El servicio no pide seña: el turno queda confirmado al reservar. */
  noDeposit?: boolean;
  /** El total que vio el cliente: si la base calcula otro (un recargo nuevo), no reserva. */
  expectedTotal: number;
}) {
  const [state, action] = useActionState<BookingState, FormData>(createBookingAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="service" value={serviceId} />
      <input type="hidden" name="pro" value={pro} />
      <input type="hidden" name="starts_at" value={startsAt} />
      <input type="hidden" name="policy_version" value={policyVersion} />
      <input type="hidden" name="expected_total" value={expectedTotal} />
      <Field label="Tu teléfono (WhatsApp)" name="phone" type="tel" autoComplete="tel" required defaultValue={phone}
        hint="Para que la barbería pueda avisarte sobre tu turno." />
      <div className="flex flex-col gap-2">
        <Label htmlFor="note">Algo que la barbería deba saber (opcional)</Label>
        <textarea id="note" name="note" maxLength={300} rows={2}
          className="w-full rounded-xl border border-input/80 bg-[#121110]/80 px-3 py-2 text-base text-foreground" />
      </div>
      <label className="flex min-h-11 items-start gap-3 text-sm text-foreground">
        <input type="checkbox" name="accept_policy" required className="mt-0.5 size-5" />
        <span>
          Leí y acepto la política de la barbería, los <a href="/terminos" target="_blank" rel="noopener" className="underline underline-offset-4">términos y condiciones</a> y
          la <a href="/privacidad" target="_blank" rel="noopener" className="underline underline-offset-4">política de privacidad</a>.
        </span>
      </label>
      <FormMessage state={state} />
      <SubmitButton pendingText="Reservando…">
        {noDeposit ? "Reservar" : coveredByCredit ? "Reservar con mi saldo a favor" : `Reservar y pagar seña (${depositLabel})`}
      </SubmitButton>
    </form>
  );
}
