"use client";

import { useActionState } from "react";
import { Field, FormMessage, type FormState, SubmitButton } from "@/components/form/form";
import { Label } from "@/components/ui/label";
import { saveStudioDataAction } from "./actions";

export type StudioData = {
  display_name: string; description: string; whatsapp: string; phone: string; address: string; instagram: string; email: string;
};

/** Datos de la barbería: lo que ven los clientes en el sitio y en los emails. */
export function StudioDataForm({ d, next }: { d: StudioData; next?: string }) {
  const [state, action] = useActionState<FormState, FormData>(saveStudioDataAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      {next && <input type="hidden" name="next" value={next} />}
      <Field label="Nombre de la barbería" name="display_name" required maxLength={120} defaultValue={d.display_name}
        hint="Como lo conocen tus clientes." />
      <div className="flex flex-col gap-2">
        <Label htmlFor="description">Descripción (opcional)</Label>
        <textarea id="description" name="description" maxLength={2000} rows={3} defaultValue={d.description}
          placeholder="Por ejemplo: cortes, barba y afeitado en Palermo."
          className="w-full rounded-xl border border-input/80 bg-[#141010]/80 p-3 text-base text-foreground" />
      </div>
      <Field label="WhatsApp" name="whatsapp" type="tel" inputMode="tel" maxLength={30} defaultValue={d.whatsapp}
        hint="Con código de país y área, por ejemplo +54 9 11 5555-0000. Los clientes te escriben acá." />
      <Field label="Dirección (opcional)" name="address" maxLength={200} defaultValue={d.address}
        hint="Aparece en el sitio y en los emails de turno confirmado." />
      <Field label="Teléfono fijo (opcional)" name="phone" type="tel" maxLength={30} defaultValue={d.phone} />
      <Field label="Instagram (opcional)" name="instagram" maxLength={31} defaultValue={d.instagram} placeholder="@tubarberia" />
      <Field label="Email de contacto (opcional)" name="email" type="email" maxLength={254} defaultValue={d.email}
        hint="Si un cliente responde un email automático, le llega acá." />
      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…">{next ? "Guardar y seguir" : "Guardar"}</SubmitButton>
    </form>
  );
}
