"use client";

import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form/form";
import { saveWinbackAction, type SettingsState } from "./actions";

/** Email «Te extrañamos»: prendido o apagado y cada cuántos días (la base decide a quién y cuándo). */
export function WinbackForm({ enabled, days }: { enabled: boolean; days: number }) {
  const [state, action] = useActionState<SettingsState, FormData>(saveWinbackAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 font-semibold">Email «Te extrañamos»</legend>
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input type="checkbox" name="winback_enabled" defaultChecked={enabled} className="mt-0.5 size-5" />
          <span>
            Escribirle a las clientas que hace tiempo no vienen
            <span className="block text-muted-foreground">
              Le llega una sola vez a cada clienta con email que no tiene turno hace esa cantidad de días ni uno reservado,
              con un botón para reservar y un link para darse de baja.
            </span>
          </span>
        </label>
        <Field label="Después de cuántos días sin venir" name="winback_days" type="number" inputMode="numeric"
          min={14} max={365} defaultValue={days} required />
      </fieldset>
      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…">Guardar</SubmitButton>
    </form>
  );
}
