"use client";

import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form/form";
import { setCommissionAction, type ProState } from "./actions";

/** % de comisión de la profesional (team.manage). Se aplica a los turnos que se cierren desde ahora. */
export function CommissionForm({ professionalId, percent }: { professionalId: string; percent: number }) {
  const [state, action] = useActionState<ProState, FormData>(setCommissionAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="professional_id" value={professionalId} />
      <Field label="Comisión (%)" name="commission_percent" type="number" inputMode="decimal" min={0} max={100} step="0.01"
        defaultValue={String(percent)} required
        hint="Sobre lo cobrado de cada turno atendido. Cambiarla no modifica los turnos ya cerrados." />
      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…" variant="outline">Guardar comisión</SubmitButton>
    </form>
  );
}
