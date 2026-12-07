"use client";

import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form/form";
import { WEEKDAYS } from "@/lib/fixed-times";
import { saveCapacityAction, saveUnassignedAction, type SettingsState } from "./actions";

/**
 * Máximo de turnos por horario (todo el estudio y, opcional, por día) y «Turnos sin profesional».
 * La base es la que lo hace cumplir, bajo bloqueo, al reservar.
 */
export function CapacitySection({ max, days, unassigned }: { max: number | null; days: Record<number, number>; unassigned: boolean }) {
  const [capState, capAction] = useActionState<SettingsState, FormData>(saveCapacityAction, undefined);
  const [unState, unAction] = useActionState<SettingsState, FormData>(saveUnassignedAction, undefined);
  return (
    <section aria-labelledby="capacidad" className="flex flex-col gap-5">
      <form action={capAction} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="capacidad" className="font-semibold">Máximo de turnos por horario</h2>
          <p className="text-sm text-muted-foreground">
            Cuántos turnos puede haber a la vez en todo el estudio, con o sin profesional asignada. Vacío = sin límite. Cada
            profesional además atiende hasta las clientas a la vez que tenga configuradas.
          </p>
        </div>
        <Field label="Máximo (todo el estudio)" name="max_concurrent" type="number" inputMode="numeric" min={1} max={50}
          defaultValue={max ?? ""} placeholder="Sin límite" />
        <details className="rounded-xl border border-border/70 p-4">
          <summary className="min-h-11 cursor-pointer py-2 text-sm">Un máximo distinto según el día (opcional)</summary>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {WEEKDAYS.map((d) => (
              <Field key={d.iso} label={d.label} name={`cap${d.iso}`} type="number" inputMode="numeric" min={1} max={50}
                defaultValue={days[d.iso] ?? ""} placeholder="General" />
            ))}
          </div>
        </details>
        <FormMessage state={capState} />
        <SubmitButton pendingText="Guardando…">Guardar máximo</SubmitButton>
      </form>

      <form action={unAction} className="flex flex-col gap-3 rounded-xl border border-border/70 p-4">
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input type="checkbox" name="unassigned_enabled" defaultChecked={unassigned} className="mt-0.5 size-5" />
          <span>
            Turnos sin profesional
            <span className="block text-muted-foreground">
              En «¿Con quién?» la clienta puede elegir «Cualquier profesional»: el turno queda sin asignar y lo atiende la que esté
              libre. Se ven aparte en la agenda («Sin asignar») y al marcar que llegó o al cobrar se elige quién la atiende. Necesita
              un máximo de turnos por horario. Si lo apagás, los turnos sin profesional que ya hay siguen valiendo.
            </span>
          </span>
        </label>
        <FormMessage state={unState} />
        <SubmitButton pendingText="Guardando…">Guardar</SubmitButton>
      </form>
    </section>
  );
}
