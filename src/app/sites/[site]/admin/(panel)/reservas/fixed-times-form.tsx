"use client";

import { useActionState, useState } from "react";
import { FormMessage, SubmitButton } from "@/components/form/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WEEKDAYS } from "@/lib/fixed-times";
import { saveFixedScheduleAction, saveProfessionalFixedAction, type SettingsState } from "./actions";

function WeekFields({ prefix, week }: { prefix: string; week: Record<number, string> }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {WEEKDAYS.map((d) => (
        <div key={d.iso} className="flex flex-col gap-1.5">
          <Label htmlFor={`${prefix}-d${d.iso}`}>{d.label}</Label>
          <Input id={`${prefix}-d${d.iso}`} name={`d${d.iso}`} defaultValue={week[d.iso] ?? ""} inputMode="text"
            placeholder="Sin turnos" autoComplete="off" className="h-11" />
        </div>
      ))}
    </div>
  );
}

/**
 * Cómo se ofrecen los horarios: «cada X minutos» (dentro del horario de atención) u «horarios
 * fijos» (solo las horas cargadas, sin mirar el horario de atención). La base decide.
 */
export function FixedScheduleForm({ mode, week, interval }: { mode: "interval" | "fixed"; week: Record<number, string>; interval: number }) {
  const [state, action] = useActionState<SettingsState, FormData>(saveFixedScheduleAction, undefined);
  const [current, setCurrent] = useState(mode);
  return (
    <form action={action} className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-semibold">Cómo se ofrecen los horarios</legend>
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input type="radio" name="slot_mode" value="interval" checked={current === "interval"} onChange={() => setCurrent("interval")} className="mt-0.5 size-5" />
          <span>
            Cada {interval} minutos
            <span className="block text-muted-foreground">Dentro del horario de atención de la barbería y de cada barbero (el intervalo se elige arriba).</span>
          </span>
        </label>
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input type="radio" name="slot_mode" value="fixed" checked={current === "fixed"} onChange={() => setCurrent("fixed")} className="mt-0.5 size-5" />
          <span>
            Horarios fijos
            <span className="block text-muted-foreground">
              Los clientes ven solo las horas que cargues para cada día, sin guiarse por el horario de atención. Siguen valiendo los
              bloqueos (vacaciones, feriados), los turnos ya ocupados y cuántos clientes atiende cada barbero a la vez.
            </span>
          </span>
        </label>
      </fieldset>
      {current === "fixed" && (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 font-semibold">Horarios fijos de la barbería</legend>
          <p className="text-sm text-muted-foreground">Las horas de inicio de cada día, separadas por comas (por ejemplo: 10:00, 12:00, 16:00). Un día vacío no tiene turnos.</p>
          <WeekFields prefix="barbería" week={week} />
        </fieldset>
      )}
      {current === "interval" && Object.values(week).some(Boolean) && (
        // Se conservan las horas cargadas aunque no se usen (por si vuelve a elegir horarios fijos).
        WEEKDAYS.map((d) => <input key={d.iso} type="hidden" name={`d${d.iso}`} value={week[d.iso] ?? ""} />)
      )}
      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…">Guardar</SubmitButton>
    </form>
  );
}

/** Horarios fijos propios de un barbero (si se cargan, se usan solo los suyos). */
export function ProfessionalFixedForm({ id, name, week }: { id: string; name: string; week: Record<number, string> }) {
  const [state, action] = useActionState<SettingsState, FormData>(saveProfessionalFixedAction, undefined);
  const own = Object.values(week).some(Boolean);
  return (
    <details className="rounded-xl border border-border/70 p-4">
      <summary className="min-h-11 cursor-pointer py-2 text-sm">
        <span className="font-semibold">{name}</span>
        <span className="text-muted-foreground"> · {own ? "horarios propios" : "usa las de la barbería"}</span>
      </summary>
      <form action={action} className="mt-3 flex flex-col gap-4">
        <input type="hidden" name="professional_id" value={id} />
        <p className="text-sm text-muted-foreground">
          Si le cargás horarios propios, se usan solo los suyos (todos los días). Dejá todo vacío para que use las de la barbería.
        </p>
        <WeekFields prefix={`p-${id}`} week={week} />
        <FormMessage state={state} />
        <SubmitButton pendingText="Guardando…">Guardar horarios de {name}</SubmitButton>
      </form>
    </details>
  );
}
