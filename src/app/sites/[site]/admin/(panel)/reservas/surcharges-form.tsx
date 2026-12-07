"use client";

import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form/form";
import { formatMinute, WEEKDAYS } from "@/lib/fixed-times";
import { archiveSurchargeAction, saveRescheduleSurchargeAction, saveSurchargeAction, type SettingsState } from "./actions";

export type Surcharge = { id: string; name: string | null; percent: number; weekdays: number[]; start_minute: number; end_minute: number };

const SHORT = ["", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

/** «Sábados de 9:00 a 13:00» (como lo arma la base para el cliente). */
export function surchargeText(s: Surcharge): string {
  const days = s.weekdays.length === 7 ? "Todos los días"
    : s.weekdays.length === 5 && [1, 2, 3, 4, 5].every((d) => s.weekdays.includes(d)) ? "Lunes a viernes"
    : s.weekdays.map((d) => SHORT[d]).join(", ");
  const hours = s.start_minute === 0 && s.end_minute === 1440 ? ""
    : s.end_minute === 1440 ? ` desde las ${formatMinute(s.start_minute)}`
    : ` de ${formatMinute(s.start_minute)} a ${formatMinute(s.end_minute)}`;
  return days + hours;
}

function SurchargeFields({ s }: { s?: Surcharge }) {
  return (
    <>
      {s && <input type="hidden" name="id" value={s.id} />}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Días</legend>
        <div className="flex flex-wrap gap-2">
          {WEEKDAYS.map((d) => (
            <label key={d.iso} className="flex min-h-11 items-center gap-2 rounded-xl border border-border/70 px-3 text-sm">
              <input type="checkbox" name="days" value={d.iso} defaultChecked={s?.weekdays.includes(d.iso)} className="size-5" />
              {d.label.slice(0, 3)}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Desde" name="start" defaultValue={s ? formatMinute(s.start_minute) : ""} placeholder="9:00" required />
        <Field label="Hasta" name="end" defaultValue={s ? formatMinute(s.end_minute) : ""} placeholder="13:00" required
          hint="«24:00» = hasta el cierre" />
      </div>
      <Field label="Recargo (%)" name="percent" type="number" inputMode="numeric" min={1} max={100}
        defaultValue={s?.percent} required />
      <Field label="Nombre (opcional)" name="name" defaultValue={s?.name ?? ""} maxLength={60}
        hint="Lo ve el cliente. Si lo dejás vacío, se muestran los días y el horario." />
    </>
  );
}

function SurchargeItem({ s }: { s: Surcharge }) {
  const [state, action] = useActionState<SettingsState, FormData>(saveSurchargeAction, undefined);
  return (
    <li className="rounded-xl border border-border/70 p-4">
      <details>
        <summary className="min-h-11 cursor-pointer py-2 text-sm">
          <span className="font-semibold">{s.percent}%</span> · {s.name ? `${s.name} (${surchargeText(s)})` : surchargeText(s)}
        </summary>
        <form action={action} className="mt-3 flex flex-col gap-4">
          <SurchargeFields s={s} />
          <FormMessage state={state} />
          <SubmitButton pendingText="Guardando…">Guardar cambios</SubmitButton>
        </form>
        <form action={archiveSurchargeAction} className="mt-2">
          <input type="hidden" name="id" value={s.id} />
          <button type="submit" className="min-h-11 text-sm text-foreground underline underline-offset-4">Quitar este recargo</button>
        </form>
      </details>
    </li>
  );
}

/**
 * Recargos por día y horario. Un turno lleva el recargo si empieza dentro de la franja; si cae en
 * varios, el mayor. Lo calcula la base al reservar y el cliente lo ve antes de confirmar.
 */
function RescheduleSurchargeForm({ mode }: { mode: "none" | "in_studio" }) {
  const [state, action] = useActionState<SettingsState, FormData>(saveRescheduleSurchargeAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-3 rounded-xl border border-border/70 p-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-semibold">Si un cliente cambia a un horario con recargo</legend>
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input type="radio" name="reschedule_surcharge" value="none" defaultChecked={mode === "none"} className="mt-0.5 size-5" />
          <span>No cobrarlo<span className="block text-muted-foreground">El turno conserva el precio que se acordó al reservar.</span></span>
        </label>
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input type="radio" name="reschedule_surcharge" value="in_studio" defaultChecked={mode === "in_studio"} className="mt-0.5 size-5" />
          <span>
            Cobrar el recargo en la barbería
            <span className="block text-muted-foreground">
              Se suma al turno y se paga en la barbería; la seña ya pagada no cambia. El cliente lo ve antes de confirmar el cambio.
            </span>
          </span>
        </label>
      </fieldset>
      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…">Guardar</SubmitButton>
    </form>
  );
}

export function SurchargesSection({ items, rescheduleMode }: { items: Surcharge[]; rescheduleMode: "none" | "in_studio" }) {
  const [state, action] = useActionState<SettingsState, FormData>(saveSurchargeAction, undefined);
  return (
    <section aria-labelledby="recargos" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="recargos" className="font-semibold">Recargos por día y horario</h2>
        <p className="text-sm text-muted-foreground">
          Por ejemplo: sábados de 9 a 13, 20 %; lunes a viernes desde las 19, 15 %. Se suma al precio del turno que empieza en esa
          franja y la seña se calcula sobre el total. Si un turno cae en más de un recargo, se aplica el mayor. El cliente lo ve
          antes de confirmar; las reservas ya hechas no cambian.
        </p>
      </div>
      {items.length > 0 && (
        <ul className="flex flex-col gap-2">
          {items.map((s) => <SurchargeItem key={s.id} s={s} />)}
        </ul>
      )}
      <RescheduleSurchargeForm mode={rescheduleMode} />
      <details className="rounded-xl border border-border/70 p-4">
        <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Agregar un recargo</summary>
        <form action={action} className="mt-3 flex flex-col gap-4">
          <SurchargeFields />
          <FormMessage state={state} />
          <SubmitButton pendingText="Guardando…">Agregar recargo</SubmitButton>
        </form>
      </details>
    </section>
  );
}
