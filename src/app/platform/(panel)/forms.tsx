"use client";

import { useActionState, useState } from "react";
import { Field, FormMessage, type FormState, SubmitButton } from "@/components/form/form";
import { Label } from "@/components/ui/label";
import { MODULE_LABEL, MODULES, suggestSlug, whatsappInvite } from "@/lib/platform";
import {
  createStudioAction, type CreateStudioState, newInvitationAction, recordPaymentAction, resetMfaAction, setPlanAction, suspendAction,
} from "../admin-actions";

const textarea = "min-h-20 w-full rounded-xl border border-input/80 bg-[#121110]/80 p-3 text-base text-foreground";
const select = "h-11 w-full rounded-xl border border-input/80 bg-[#121110]/80 px-3 text-base text-foreground";

/** El link de invitación, una sola vez: copiar o mandar por WhatsApp. */
function InviteLink({ s }: { s: CreateStudioState }) {
  const [copied, setCopied] = useState(false);
  if (!s?.url) return null;
  return (
    <div role="status" className="flex flex-col gap-3 rounded-2xl border border-[#ceb7a4] bg-status-pending/15 p-4">
      <p className="text-sm font-semibold text-foreground">Link para el dueño (se muestra una sola vez, vence en 14 días)</p>
      <code className="block select-all break-all rounded-xl bg-[#121110]/80 p-3 text-sm text-foreground">{s.url}</code>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="min-h-11 rounded-full border border-[#434140] px-4 text-sm text-foreground"
          onClick={async () => { await navigator.clipboard.writeText(s.url!); setCopied(true); }}>
          {copied ? "¡Copiado!" : "Copiar link"}
        </button>
        <a href={whatsappInvite(s.url, s.name ?? "tu barbería", s.phone)} target="_blank" rel="noopener noreferrer"
          className="flex min-h-11 items-center rounded-full border border-[#434140] px-4 text-sm text-foreground">
          Mandar por WhatsApp
        </a>
      </div>
    </div>
  );
}

export function NewStudioForm({ plans }: { plans: { key: string; name: string }[] }) {
  const [state, action] = useActionState<CreateStudioState, FormData>(createStudioAction, undefined);
  const [slug, setSlug] = useState("");
  const [touched, setTouched] = useState(false);
  if (state?.url) {
    return (
      <div className="flex flex-col gap-4">
        <FormMessage state={{ ok: `Listo: creamos «${state.name}» (${state.slug}).` }} />
        <InviteLink s={state} />
        <a href="/estudios" className="text-sm underline underline-offset-4">Volver a las barberías</a>
      </div>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label="Nombre de la barbería" name="name" required maxLength={120}
        onChange={(e) => { if (!touched) setSlug(suggestSlug(e.currentTarget.value)); }} />
      <Field label="Dirección" name="slug" required maxLength={63} value={slug}
        onChange={(e) => { setTouched(true); setSlug(e.currentTarget.value.toLowerCase()); }}
        hint={`El sitio va a ser ${slug || "direccion"}.<tu dominio>. Solo minúsculas, números y guiones.`} />
      <Field label="Email del dueño" name="owner_email" type="email" required hint="Con ese email crea su cuenta desde el link." />
      <Field label="WhatsApp del dueño (opcional)" name="owner_phone" type="tel" hint="Para mandarle el link directo." />
      <div className="flex flex-col gap-2">
        <Label htmlFor="plan">Plan</Label>
        <select id="plan" name="plan" defaultValue="inicial" className={select}>
          {plans.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
        </select>
      </div>
      <Field label="Días de prueba" name="trial_days" type="number" min={0} max={90} defaultValue={14} />
      <FormMessage state={state} />
      <SubmitButton pendingText="Creando…">Crear barbería</SubmitButton>
    </form>
  );
}

export function NewInvitationForm({ id, slug, name }: { id: string; slug: string; name: string }) {
  const [state, action] = useActionState<CreateStudioState, FormData>(newInvitationAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="name" value={name} />
      <Field label="Email del dueño" name="email" type="email" required />
      <FormMessage state={state?.url ? undefined : state} />
      <InviteLink s={state} />
      {!state?.url && <SubmitButton variant="outline" pendingText="Generando…">Generar link nuevo</SubmitButton>}
    </form>
  );
}

export function SuspendForm({ id, suspended }: { id: string; suspended: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(suspendAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="mode" value={suspended ? "reactivate" : "suspend"} />
      <div className="flex flex-col gap-2">
        <Label htmlFor="reason">{suspended ? "Motivo de la reactivación" : "Motivo (la barbería lo ve)"}</Label>
        <textarea id="reason" name="reason" required minLength={3} maxLength={300} className={textarea}
          placeholder={suspended ? "Por ejemplo: pagó noviembre" : "Por ejemplo: abono de noviembre vencido, escribinos por WhatsApp"} />
      </div>
      {!suspended && (
        <p className="text-sm text-muted-foreground">La barbería queda en solo lectura: su equipo ve todo pero no puede operar, y el sitio no toma reservas. No se borra nada.</p>
      )}
      <FormMessage state={state} />
      <SubmitButton variant="outline" pendingText="Guardando…">{suspended ? "Reactivar la barbería" : "Suspender la barbería"}</SubmitButton>
    </form>
  );
}

export function PlanForm({ id, plans, current }: {
  id: string; plans: { key: string; name: string; modules: string[] }[];
  current: { key: string; modules_on: string[]; modules_off: string[]; trial_until: string | null };
}) {
  const [state, action] = useActionState<FormState, FormData>(setPlanAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={id} />
      <div className="flex flex-col gap-2">
        <Label htmlFor="plan-key">Plan</Label>
        <select id="plan-key" name="plan" defaultValue={current.key} className={select}>
          {plans.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.modules.map((m) => MODULE_LABEL[m as keyof typeof MODULE_LABEL] ?? m).join(", ")})</option>)}
        </select>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium text-foreground">Módulos aparte del plan</legend>
        {MODULES.map((m) => (
          <div key={m} className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor={`m_${m}`}>{MODULE_LABEL[m]}</Label>
            <select id={`m_${m}`} name={`m_${m}`} className="h-11 rounded-xl border border-input/80 bg-[#121110]/80 px-3 text-sm text-foreground"
              defaultValue={current.modules_on.includes(m) ? "on" : current.modules_off.includes(m) ? "off" : ""}>
              <option value="">Como el plan</option>
              <option value="on">Prendido</option>
              <option value="off">Apagado</option>
            </select>
          </div>
        ))}
      </fieldset>
      <Field label="Prueba hasta (opcional)" name="trial_until" type="date" defaultValue={current.trial_until ?? ""} />
      <FormMessage state={state} />
      <SubmitButton variant="outline" pendingText="Guardando…">Guardar plan</SubmitButton>
    </form>
  );
}

export function PaymentForm({ id, today }: { id: string; today: string }) {
  const [state, action] = useActionState<FormState, FormData>(recordPaymentAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <Field label="Fecha de pago" name="paid_on" type="date" required defaultValue={today} />
      <Field label="Monto ($)" name="amount" inputMode="decimal" required placeholder="25000" hint="Para corregir un error, cargá un ajuste con el monto en negativo." />
      <div className="flex flex-col gap-2">
        <Label htmlFor="method">Medio</Label>
        <select id="method" name="method" defaultValue="transferencia" className={select}>
          <option value="transferencia">Transferencia</option>
          <option value="mercadopago">Mercado Pago</option>
          <option value="efectivo">Efectivo</option>
          <option value="otro">Otro</option>
          <option value="ajuste">Ajuste (corrección)</option>
        </select>
      </div>
      <Field label="Cubre hasta" name="covers_until" type="date" required />
      <Field label="Nota (opcional)" name="note" maxLength={300} placeholder="Por ejemplo: noviembre" />
      <FormMessage state={state} />
      <SubmitButton variant="outline" pendingText="Guardando…">Cargar abono</SubmitButton>
    </form>
  );
}

export function ResetMfaForm({ userId, email }: { userId: string; email: string }) {
  const [state, action] = useActionState<FormState, FormData>(resetMfaAction, undefined);
  const [open, setOpen] = useState(false);
  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} className="min-h-11 text-sm text-foreground underline underline-offset-4">Reiniciar los dos pasos</button>;
  }
  return (
    <form action={action} className="flex flex-col gap-3 rounded-2xl border border-border p-3">
      <input type="hidden" name="user_id" value={userId} />
      <p className="text-sm text-foreground">Se borran los celulares de <strong>{email}</strong>; al entrar va a tener que registrar uno nuevo.</p>
      <Field label="Motivo" name="reason" required minLength={3} maxLength={200} placeholder="Perdió el celular" />
      <label className="flex min-h-11 items-start gap-3 text-sm text-foreground">
        <input type="checkbox" name="verified" required className="mt-0.5 size-5" />
        <span>Verifiqué que es él (videollamada o WhatsApp con su número de siempre).</span>
      </label>
      <FormMessage state={state} />
      <SubmitButton variant="outline" pendingText="Reiniciando…">Reiniciar</SubmitButton>
    </form>
  );
}
