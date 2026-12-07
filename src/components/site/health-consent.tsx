"use client";

import { useActionState } from "react";
import { FormMessage, type FormState, SubmitButton } from "@/components/form/form";
import { acceptLegalAction, giveHealthConsentAction, revokeHealthConsentAction } from "@/app/sites/[site]/client-actions";

/**
 * «Mis datos» (Sprint 10 · §9, D9): autorización para datos de salud (alergias) y lo que la barbería
 * tiene guardado. Retirarla es un derecho del cliente (Ley 25.326): va más abajo, en «Privacidad»
 * (PrivacySection), con una confirmación que explica la consecuencia.
 */
export function HealthConsentCard({ text, consent }: {
  text: string;
  consent: { active: boolean; via: "client_online" | "staff_paper" | null; grantedAt: string | null; allergies: string | null };
}) {
  const [give, giveAction] = useActionState<FormState, FormData>(giveHealthConsentAction, undefined);
  return (
    <section aria-labelledby="salud" className="glass flex min-w-0 flex-col gap-3 rounded-[1.1rem] p-5">
      <h2 id="salud" className="text-[1.05rem] font-semibold break-words text-foreground">Alergias y cuidados de salud</h2>
      {consent.active ? (
        <>
          <p className="text-sm text-foreground">
            {consent.via === "staff_paper"
              ? "Diste tu autorización firmando en la barbería."
              : "Autorizaste a la barbería a guardar tus alergias o cuidados de salud."}
          </p>
          <p className="text-sm break-words text-muted-foreground">Guardado: {consent.allergies ?? "nada por ahora (lo carga la barbería cuando se lo contás)."}</p>
          <FormMessage state={give} />
        </>
      ) : (
        <form action={giveAction} className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Si tenés alergias (por ejemplo, al látex o a algún producto), la barbería puede anotarlas para cuidarte. Es un dato de salud:
            lo guarda solo si vos lo autorizás.
          </p>
          <label className="flex min-h-11 items-start gap-3 text-sm text-foreground">
            <input type="checkbox" name="consent" required className="mt-0.5 size-5 shrink-0" />
            <span className="min-w-0">{text}</span>
          </label>
          <FormMessage state={give} />
          <SubmitButton variant="outline" pendingText="Guardando…">Dar mi autorización</SubmitButton>
        </form>
      )}
    </section>
  );
}

/**
 * «Privacidad», al final de «Mis datos»: retirar la autorización para datos de salud. Es un derecho
 * del cliente, así que siempre está, pero fuera de la vista principal y con confirmación
 * (un <details> nativo: funciona sin JavaScript). Queda montada después de retirar, para mostrar
 * el mensaje.
 */
export function PrivacySection({ consentActive }: { consentActive: boolean }) {
  const [revoke, revokeAction] = useActionState<FormState, FormData>(revokeHealthConsentAction, undefined);
  return (
    <section aria-labelledby="privacidad" className="flex min-w-0 flex-col gap-3">
      <h2 id="privacidad" className="text-lg font-semibold text-foreground">Privacidad</h2>
      <p className="text-sm text-muted-foreground">
        Cómo cuidamos tus datos: <a href="/privacidad" className="text-foreground underline underline-offset-4">política de privacidad</a>.
      </p>
      <FormMessage state={revoke} />
      {consentActive && (
        <details className="glass group rounded-[1.1rem] p-5">
          <summary className="min-h-11 cursor-pointer py-2 text-sm text-foreground underline underline-offset-4">
            Retirar mi autorización para datos de salud
          </summary>
          <form action={revokeAction} className="mt-3 flex flex-col gap-3">
            <p className="text-sm text-foreground">
              Si la retirás, la barbería borra tus alergias y cuidados de salud y <strong>deja de tenerlos en cuenta al atenderte</strong>.
              Podés volver a darla cuando quieras.
            </p>
            <SubmitButton variant="outline" pendingText="Retirando…">
              Retirar mi autorización y borrar mis datos de salud
            </SubmitButton>
          </form>
        </details>
      )}
    </section>
  );
}

export function AcceptLegalCard() {
  const [state, action] = useActionState<FormState, FormData>(acceptLegalAction, undefined);
  if (state?.ok) return <FormMessage state={state} />;
  return (
    <form action={action} className="flex flex-col gap-3 rounded-2xl border border-[#d4b59d] bg-status-pending/15 p-4">
      <p className="text-sm text-foreground">Actualizamos los términos y la política de privacidad. Para seguir, leelos y aceptalos.</p>
      <label className="flex min-h-11 items-start gap-3 text-sm text-foreground">
        <input type="checkbox" name="accept_legal" required className="mt-0.5 size-5" />
        <span>
          Acepto los <a href="/terminos" target="_blank" rel="noopener" className="underline underline-offset-4">términos y condiciones</a> y
          la <a href="/privacidad" target="_blank" rel="noopener" className="underline underline-offset-4">política de privacidad</a>.
        </span>
      </label>
      <FormMessage state={state} />
      <SubmitButton variant="outline" pendingText="Guardando…">Aceptar</SubmitButton>
    </form>
  );
}
