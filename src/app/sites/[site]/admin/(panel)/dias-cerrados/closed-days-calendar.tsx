"use client";

import { useActionState, useState } from "react";
import { FormMessage, SubmitButton } from "@/components/form/form";
import { Input } from "@/components/ui/input";
import { CLOSED_KINDS, type ClosedKind, type DayState } from "@/lib/closed-days";
import { formatDayShort } from "@/lib/booking-format";
import { cn } from "cn";
import { saveClosedDaysAction, type ClosedDaysState } from "./actions";

type Choice = { kind: ClosedKind; note: string };
const WEEK = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const select = "h-11 w-full rounded-xl border border-input/80 bg-[#141010]/80 px-3 text-base text-foreground";

/**
 * Calendario del mes: tocar un día lo marca como cerrado o lo vuelve a abrir. Nada se guarda hasta
 * «Guardar» (todo junto). Los días cerrados por otro bloqueo se ven pero no se tocan acá.
 */
export function ClosedDaysCalendar({
  month, professional, weeks, states, today,
}: {
  month: string;
  professional: string;
  weeks: (string | null)[][];
  states: Record<string, DayState>;
  today: string;
}) {
  const [state, action] = useActionState<ClosedDaysState, FormData>(saveClosedDaysAction, undefined);
  const initial: Record<string, Choice> = {};
  for (const [d, s] of Object.entries(states)) if (s.state === "own") initial[d] = { kind: s.kind, note: s.note };
  const [chosen, setChosen] = useState<Record<string, Choice>>(initial);

  const toggle = (d: string) =>
    setChosen((c) => {
      const next = { ...c };
      if (next[d]) delete next[d];
      else next[d] = { kind: "day_off", note: "" };
      return next;
    });
  const edit = (d: string, patch: Partial<Choice>) => setChosen((c) => ({ ...c, [d]: { ...c[d], ...patch } }));
  const days = Object.keys(chosen).sort();
  const payload = JSON.stringify(days.map((d) => ({ day: d, ...chosen[d] })));
  const changed = payload !== JSON.stringify(Object.keys(initial).sort().map((d) => ({ day: d, ...initial[d] })));

  return (
    <form action={action} className="flex flex-col gap-5">
      <input type="hidden" name="month" value={month} />
      <input type="hidden" name="professional" value={professional} />
      <input type="hidden" name="days" value={payload} />
      {state?.confirm && <input type="hidden" name="confirm" value={state.confirm} />}

      <table className="w-full table-fixed border-separate border-spacing-1 text-center">
        <thead>
          <tr>{WEEK.map((w) => <th key={w} scope="col" className="pb-1 text-xs font-medium text-muted-foreground">{w}</th>)}</tr>
        </thead>
        <tbody>
          {weeks.map((week, i) => (
            <tr key={i}>
              {week.map((d, j) => {
                if (!d) return <td key={j} />;
                const fixed = states[d]?.state === "fixed" ? (states[d] as { reason: string }).reason : null;
                const closed = Boolean(chosen[d]) || Boolean(fixed);
                const num = Number(d.slice(8));
                return (
                  <td key={j} className="p-0">
                    <button
                      type="button"
                      disabled={Boolean(fixed)}
                      onClick={() => toggle(d)}
                      aria-pressed={Boolean(chosen[d])}
                      aria-label={`${formatDayShort(d)}: ${fixed ?? (chosen[d] ? "cerrado" : "se trabaja")}`}
                      title={fixed ?? undefined}
                      className={cn(
                        "flex h-11 w-full items-center justify-center rounded-xl border text-sm tabular-nums transition-colors",
                        closed ? "border-[#8d4d49] bg-status-cancel/60 text-status-cancel-foreground line-through" : "border-border/60 hover:bg-white/5",
                        fixed && "cursor-not-allowed opacity-70",
                        d === today && "ring-1 ring-ring",
                      )}
                    >
                      {num}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-sm text-muted-foreground">
        Tocá un día para cerrarlo o volver a abrirlo. Los cerrados que no se pueden tocar vienen de otro bloqueo (de varios días o de todo
        la barbería) y se cambian en «Bloqueos».
      </p>

      {days.length > 0 && (
        <section aria-labelledby="motivos" className="flex flex-col gap-3">
          <h2 id="motivos" className="font-semibold">Días cerrados de este mes</h2>
          <ul className="flex flex-col gap-3">
            {days.map((d) => (
              <li key={d} className="flex flex-col gap-2 rounded-xl border border-border/70 p-3">
                <span className="text-sm font-semibold">{formatDayShort(d)}</span>
                <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
                  <select aria-label={`Motivo del ${formatDayShort(d)}`} value={chosen[d].kind}
                    onChange={(e) => edit(d, { kind: e.target.value as ClosedKind })} className={select}>
                    {CLOSED_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                  </select>
                  <Input aria-label={`Nota del ${formatDayShort(d)} (opcional)`} placeholder="Nota (opcional)" maxLength={200}
                    value={chosen[d].note} onChange={(e) => edit(d, { note: e.target.value })} className="h-11" />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {state?.confirm && (
        <p role="alert" className="rounded-2xl border border-[#d4b59d] bg-status-pending/20 p-3.5 text-sm text-foreground">
          {state.confirm === 1 ? "Hay 1 turno" : `Hay ${state.confirm} turnos`} en los días que vas a cerrar. Cerrar el día no los
          cancela: quedan como están y tenés que avisarle a cada cliente o cancelarlos desde la agenda. ¿Cerrar igual?
        </p>
      )}
      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…">
        {state?.confirm ? "Sí, cerrar esos días" : changed ? "Guardar los días cerrados" : "Guardar"}
      </SubmitButton>
    </form>
  );
}
