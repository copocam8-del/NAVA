"use client";

import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form/form";
import { saveLoyaltyAction, type SettingsState } from "./actions";

export type LoyaltyProgram = {
  enabled: boolean;
  stamps_required: number;
  reward_text: string;
  stamp_months: number | null;
};

/**
 * Tarjeta de fidelidad (20261202000200): cada N turnos atendidos, un premio que el dueño escribe con sus
 * palabras. Con el premio, el turno siguiente no paga seña; el dueño lo aplica al cobrar como quiera.
 */
export function LoyaltyForm({ program }: { program: LoyaltyProgram | null }) {
  const [state, action] = useActionState<SettingsState, FormData>(saveLoyaltyAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold">Tarjeta de fidelidad</h2>
        <p className="text-sm text-muted-foreground">
          Cada turno atendido suma un sello (las faltas y los cancelados no). Con la tarjeta completa, el cliente tiene su premio:
          el próximo turno que saque no paga seña y en la agenda y en la caja vas a ver «Premio». Lo aplicás al cobrar como quieras
          (descuento o adicional). Al atenderla, la tarjeta vuelve a empezar; si cancela o falta, el premio le vuelve.
          El cliente ve la tarjeta en «Mis datos» y en el inicio del sitio.
        </p>
      </div>
      <label className="flex min-h-11 items-start gap-3 text-sm">
        <input type="checkbox" name="enabled" defaultChecked={program?.enabled ?? false} className="mt-0.5 size-5" />
        <span>Tarjeta de fidelidad prendida</span>
      </label>
      <Field label="Se completa con (turnos atendidos)" name="stamps" type="number" inputMode="numeric" min={2} max={50}
        defaultValue={program?.stamps_required ?? 10} required />
      <Field label="El premio (lo ve el cliente)" name="reward_text" maxLength={120} minLength={3}
        defaultValue={program?.reward_text ?? ""} placeholder="Ej.: Un arreglo de barba de regalo" required />
      <Field label="Los sellos vencen a los (meses, opcional)" name="stamp_months" type="number" inputMode="numeric" min={1} max={36}
        defaultValue={program?.stamp_months ?? ""} placeholder="Nunca" />
      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…">Guardar tarjeta</SubmitButton>
    </form>
  );
}
