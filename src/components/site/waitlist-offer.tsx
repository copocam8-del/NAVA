"use client";

import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/form/form";
import { joinWaitlistAction, type WaitlistState } from "@/app/sites/[site]/waitlist-actions";

/** «Anotarme en la lista de espera» para un día sin horarios (la base decide si se puede). */
export function WaitlistOffer({ serviceId, professionalId, day, dayLabel }: {
  serviceId: string; professionalId: string | null; day: string; dayLabel: string;
}) {
  const [state, action] = useActionState<WaitlistState, FormData>(joinWaitlistAction, undefined);
  return (
    <form action={action} className="glass flex flex-col gap-3 rounded-[1.1rem] p-4 text-card-foreground">
      <input type="hidden" name="service" value={serviceId} />
      <input type="hidden" name="pro" value={professionalId ?? ""} />
      <input type="hidden" name="day" value={day} />
      <p className="text-sm">
        ¿Te sirve el {dayLabel}? Anotate en la lista de espera: si se libera un horario, te avisamos por email.
      </p>
      <FormMessage state={state} />
      {!state?.ok && <SubmitButton pendingText="Anotando…" variant="outline">Anotarme en la lista de espera</SubmitButton>}
    </form>
  );
}
