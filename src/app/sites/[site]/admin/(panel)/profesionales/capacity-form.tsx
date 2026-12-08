"use client";

import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/form/form";
import { Label } from "@/components/ui/label";
import { setCapacityAction, type ProState } from "./actions";

const select = "h-11 w-full rounded-xl border border-input/80 bg-[#121110]/80 px-3 text-base text-foreground";

/** Cuántos clientes atiende a la vez (la base asigna los lugares y no deja superarlos). */
export function CapacityForm({ professionalId, capacity }: { professionalId: string; capacity: number }) {
  const [state, action] = useActionState<ProState, FormData>(setCapacityAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="professional_id" value={professionalId} />
      <div className="flex flex-col gap-2">
        <Label htmlFor="max_parallel">Clientes a la vez</Label>
        <select id="max_parallel" name="max_parallel" defaultValue={String(capacity)} className={select} aria-describedby="max_parallel-hint">
          <option value="1">1 (de a una)</option>
          <option value="2">2 a la vez</option>
          <option value="3">3 a la vez</option>
        </select>
        <p id="max_parallel-hint" className="text-sm text-muted-foreground">
          Por ejemplo, si mientras actúa el color de un cliente atiende a otro. No se puede bajar si hay turnos por venir que se superponen.
        </p>
      </div>
      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…" variant="outline">Guardar</SubmitButton>
    </form>
  );
}
