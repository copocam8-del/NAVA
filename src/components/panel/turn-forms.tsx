"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState, useTransition } from "react";
import {
  cancelBookingAction,
  correctNoShowAction,
  assignAppointmentAction,
  changeServiceAction,
  type ChangePreview,
  previewChangeServiceAction,
  rescheduleBookingAction,
  type TurnoState,
} from "@/app/sites/[site]/admin/(panel)/turnos/actions";
import { Field, FormMessage, SubmitButton } from "@/components/form/form";
import { Label } from "@/components/ui/label";
import { formatMoney } from "@/lib/money";

const select = "h-11 rounded-xl border border-input/80 bg-[#141010]/80 px-3 text-base text-foreground";
const box = "flex flex-col gap-3 rounded-2xl border p-3.5 text-sm";

/** Si la base dice que cambió la consecuencia, se vuelve a pedir la página (muestra la nueva). */
function useRefreshOnError(state: TurnoState) {
  const router = useRouter();
  useEffect(() => {
    if (state?.error) router.refresh();
  }, [state, router]);
}

/**
 * Cancelar un turno confirmado (C5, C6): primero, ¿quién cancela? La clienta → regla de
 * 24 h (se muestra la consecuencia exacta). El estudio → motivo obligatorio y saldo a
 * favor o devolución: la clienta nunca pierde la seña.
 */
export function CancelTurnForm({
  id,
  clientConsequence,
  expectedClient,
  keepsDeposit,
  amountLabel,
  canRefund,
  maybeOffline,
}: {
  id: string;
  clientConsequence: string;
  expectedClient: "credited" | "forfeited" | "none";
  keepsDeposit: boolean;
  amountLabel: string;
  canRefund: boolean;
  maybeOffline: boolean;
}) {
  const [state, action] = useActionState<TurnoState, FormData>(cancelBookingAction, undefined);
  useRefreshOnError(state);
  const [by, setBy] = useState<"client" | "studio" | "">("");
  const [mode, setMode] = useState<"credit" | "refund">("credit");
  const noDeposit = expectedClient === "none";

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="expected_client" value={expectedClient} />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-medium">¿Quién cancela?</legend>
        <label className="flex min-h-11 items-center gap-3">
          <input type="radio" name="by" value="client" checked={by === "client"} onChange={() => setBy("client")} className="size-5" />
          La clienta (avisó que no viene)
        </label>
        <label className="flex min-h-11 items-center gap-3">
          <input type="radio" name="by" value="studio" checked={by === "studio"} onChange={() => setBy("studio")} className="size-5" />
          El estudio
        </label>
      </fieldset>

      {by === "client" && (
        <p className={`${box} ${keepsDeposit ? "border-border bg-[#1d1716]/85" : "border-[#8d4d49] bg-status-cancel/50"}`}>{clientConsequence}</p>
      )}

      {by === "studio" && (
        <div className="flex flex-col gap-3">
          <p className={`${box} border-border bg-[#1d1716]/85`}>
            {noDeposit ? "Este turno no pide seña: no hay nada que devolver." : `Si cancela el estudio, la clienta nunca pierde la seña (${amountLabel}).`}
          </p>
          <Field label="Motivo (la clienta lo va a ver)" name="reason" required minLength={3} maxLength={200} />
          {!noDeposit && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium">¿Qué prefiere la clienta?</legend>
            <label className="flex min-h-11 items-center gap-3">
              <input type="radio" name="refund_mode" value="credit" checked={mode === "credit"} onChange={() => setMode("credit")} className="size-5" />
              Saldo a favor para su próximo turno
            </label>
            <label className={`flex min-h-11 items-center gap-3 ${canRefund ? "" : "opacity-60"}`}>
              <input type="radio" name="refund_mode" value="refund" disabled={!canRefund} checked={mode === "refund"} onChange={() => setMode("refund")} className="size-5" />
              Que le devolvamos el dinero{canRefund ? "" : " (hace falta permiso de caja)"}
            </label>
          </fieldset>
          )}
          {mode === "refund" && !noDeposit && (
            <p className="text-muted-foreground">
              Si pagó con Mercado Pago, la devolución se pide sola. Lo que se había cubierto con saldo vuelve como saldo.
            </p>
          )}
          {mode === "refund" && maybeOffline && !noDeposit && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="refund_method">Si la seña se cobró en el estudio, ¿cómo se la devolvés?</Label>
              <select id="refund_method" name="refund_method" className={select} defaultValue="transfer">
                <option value="transfer">Transferencia</option>
                <option value="cash">Efectivo</option>
              </select>
            </div>
          )}
        </div>
      )}

      <FormMessage state={state} />
      {by && (
        <SubmitButton pendingText="Cancelando…" variant="destructive">
          {by === "studio" ? "Cancelar por el estudio"
            : noDeposit ? "Cancelar (sin costo)"
            : keepsDeposit ? "Cancelar (la seña pasa al saldo)" : "Cancelar (la seña se pierde)"}
        </SubmitButton>
      )}
    </form>
  );
}

/** Reprogramar desde el panel: profesional, día y hora; la consecuencia sale de la base. */
export function RescheduleTurnForm({
  id,
  professionals,
  currentProfessional,
  defaultDate,
  defaultTime,
  expected,
  consequence,
  canCash,
}: {
  id: string;
  professionals: { id: string; name: string }[];
  currentProfessional: string;
  defaultDate: string;
  defaultTime: string;
  expected: "transferred" | "forfeited" | "none";
  consequence: string;
  canCash: boolean;
}) {
  const [state, action] = useActionState<TurnoState, FormData>(rescheduleBookingAction, undefined);
  useRefreshOnError(state);
  // Controlados: si aparece el aviso del recargo, los datos elegidos siguen ahí para confirmar.
  const [pro, setPro] = useState(currentProfessional);
  const [date, setDate] = useState(defaultDate);
  const [time, setTime] = useState(defaultTime);
  const [force, setForce] = useState(false);
  const [payment, setPayment] = useState("pending");
  // ¿Quién pide el cambio? Si lo pide el estudio, la clienta nunca pierde la seña (pasa entera al turno nuevo).
  const [by, setBy] = useState<"client" | "studio" | "">("");
  const shown = by === "studio" ? (expected === "none" ? "none" : "transferred") : expected;
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="expected" value={shown} />
      {state?.surcharge && <input type="hidden" name="expected_surcharge" value={state.surcharge.due} />}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-medium">¿Quién pide el cambio?</legend>
        <label className="flex min-h-11 items-center gap-3">
          <input type="radio" name="by" value="client" checked={by === "client"} onChange={() => setBy("client")} className="size-5" required />
          La clienta
        </label>
        <label className="flex min-h-11 items-center gap-3">
          <input type="radio" name="by" value="studio" checked={by === "studio"} onChange={() => setBy("studio")} className="size-5" />
          El estudio
        </label>
      </fieldset>
      {by === "client" && (
        <p className={`${box} ${expected !== "forfeited" ? "border-border bg-[#1d1716]/85" : "border-[#8d4d49] bg-status-cancel/50"}`}>{consequence}</p>
      )}
      {by === "studio" && (
        <p className={`${box} border-border bg-[#1d1716]/85`}>
          {expected === "none"
            ? "Este turno no pide seña: el cambio no tiene consecuencias."
            : "Lo pide el estudio: la clienta conserva la seña entera, que pasa al turno nuevo. No paga nada de nuevo."}
        </p>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="professional">Profesional</Label>
        <select id="professional" name="professional" value={pro} onChange={(e) => setPro(e.target.value)} className={select}>
          {professionals.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Día" name="date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        <Field label="Hora" name="time" type="time" step={300} required value={time} onChange={(e) => setTime(e.target.value)} />
      </div>
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input type="checkbox" name="force" checked={force} onChange={(e) => setForce(e.target.checked)} className="size-5" />
        Fuera del horario o sobre un bloqueo: lo atiendo igual (nunca encima de otro turno)
      </label>
      {shown === "forfeited" && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="payment">Seña nueva</Label>
          <select id="payment" name="payment" value={payment} onChange={(e) => setPayment(e.target.value)} className={select}>
            <option value="pending">Queda esperando pago (o la cubre su saldo)</option>
            {canCash && <option value="transfer">Ya la pagó por transferencia</option>}
            {canCash && <option value="cash">Ya la pagó en efectivo</option>}
          </select>
        </div>
      )}
      {state?.surcharge && (
        <p role="status" className={`${box} border-[#d4b59d] bg-status-pending/15`}>
          {state.surcharge.text} Si cambiás el día o la hora, se vuelve a calcular.
        </p>
      )}
      <FormMessage state={state} />
      <SubmitButton pendingText="Reprogramando…">{state?.surcharge ? "Reprogramar con el recargo" : "Reprogramar"}</SubmitButton>
    </form>
  );
}

export function CorrectNoShowForm({ id }: { id: string }) {
  const [state, action] = useActionState<TurnoState, FormData>(correctNoShowAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <Field label="¿Por qué se corrige? (vino y se marcó mal, por ejemplo)" name="reason" required minLength={3} maxLength={200} />
      <FormMessage state={state} />
      <SubmitButton pendingText="Corrigiendo…" variant="outline">Corregir: vino y fue atendida</SubmitButton>
    </form>
  );
}

/**
 * Turno sin profesional: elegir quién la atiende (solo las que están libres a esa hora). Se pide antes de
 * marcar que llegó o de cobrar; la base vuelve a controlar que esté libre.
 */
export function AssignTurnForm({ id, options, next }: { id: string; options: { id: string; name: string }[]; next?: string }) {
  const [state, action] = useActionState<TurnoState, FormData>(assignAppointmentAction, undefined);
  useRefreshOnError(state);
  if (options.length === 0) {
    return (
      <p className={`${box} border-[#8d4d49] bg-status-cancel/50`}>
        Ninguna profesional que hace este servicio está libre a esa hora. Liberá un lugar o reprogramá el turno.
      </p>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      {next && <input type="hidden" name="next" value={next} />}
      <div className="flex flex-col gap-2">
        <Label htmlFor={`asignar-${id}`}>¿Quién la atiende?</Label>
        <select id={`asignar-${id}`} name="professional" required defaultValue="" className={select}>
          <option value="" disabled>Elegí una profesional libre</option>
          {options.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      <FormMessage state={state} />
      <SubmitButton pendingText="Asignando…">Asignar</SubmitButton>
    </form>
  );
}

/**
 * Cambiar el servicio del turno: se cancela como estudio (la seña queda como saldo a favor) y se crea el
 * turno nuevo en el mismo horario, con el saldo para la seña. Lo hace la base, todo o nada. Al elegir el
 * servicio se muestra la vista previa de la base (total con recargo, seña, saldo, premio) y se confirma
 * con ese total: si cambió, la base no hace nada.
 */
export function ChangeServiceForm({ id, services, depositLabel }: {
  id: string;
  services: { id: string; name: string; price: string }[];
  depositLabel: string | null;
}) {
  const [state, action] = useActionState<TurnoState, FormData>(changeServiceAction, undefined);
  useRefreshOnError(state);
  const [service, setService] = useState("");
  const [preview, setPreview] = useState<{ service: string; data?: ChangePreview; error?: string } | null>(null);
  const [loading, startLoading] = useTransition();
  if (services.length === 0) {
    return <p className={`${box} border-border bg-[#1d1716]/85`}>No hay otros servicios que se puedan cargar con esta profesional.</p>;
  }
  const choose = (value: string) => {
    setService(value);
    setPreview(null);
    if (!value) return;
    startLoading(async () => {
      const r = await previewChangeServiceAction(id, value);
      setPreview({ service: value, data: r.preview, error: r.error });
    });
  };
  const p = preview?.service === service ? preview.data : undefined;
  const fmt = (n: number) => formatMoney(Number(n), p?.currency);
  const toPay = p ? Number(p.deposit_minor) - Number(p.credit_applied_minor) : 0;
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="expected_total" value={p ? String(p.price_minor) : ""} />
      <p className={`${box} border-border bg-[#1d1716]/85`}>
        Se cancela este turno como estudio y se carga el servicio nuevo a la misma hora, con la misma profesional.
        {depositLabel
          ? ` La seña pagada (${depositLabel}) no se pierde: queda como saldo a favor y se usa para la seña del turno nuevo.`
          : " Este turno no tiene seña pagada."}
        {" "}Si no hay lugar, no se cambia nada.
      </p>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`servicio-${id}`}>Servicio nuevo</Label>
        <select id={`servicio-${id}`} name="service" required value={service} onChange={(e) => choose(e.target.value)} className={select}>
          <option value="" disabled>Elegí el servicio</option>
          {services.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.price}</option>)}
        </select>
      </div>
      {loading && <p className="text-sm text-muted-foreground" role="status">Calculando el total…</p>}
      {!loading && preview?.service === service && preview.error && (
        <p className={`${box} border-[#7a3b36] bg-[#2a1715]/85`} role="alert">{preview.error}</p>
      )}
      {!loading && p && (
        <dl aria-label="El turno nuevo" className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm">
          {Number(p.surcharge_minor) > 0 && (
            <>
              <dt>Precio del servicio{p.price_is_from ? " (desde)" : ""}</dt>
              <dd className="text-right">{fmt(p.base_price_minor)}</dd>
              <dt>Recargo {p.surcharge_percent}%{p.surcharge_label ? ` (${p.surcharge_label})` : ""}</dt>
              <dd className="text-right">+ {fmt(p.surcharge_minor)}</dd>
            </>
          )}
          <dt className="font-semibold">Total{p.price_is_from ? " (desde)" : ""}</dt>
          <dd className="text-right font-semibold">{fmt(p.price_minor)}</dd>
          {p.loyalty_reward ? (
            <>
              <dt>Seña</dt>
              <dd className="text-right">No paga</dd>
              <dt className="col-span-2">Premio: {p.loyalty_reward}</dt>
            </>
          ) : !p.requires_deposit ? (
            <>
              <dt>Seña</dt>
              <dd className="text-right">No pide</dd>
            </>
          ) : (
            <>
              <dt>Seña</dt>
              <dd className="text-right">{fmt(p.deposit_minor)}</dd>
              {Number(p.credit_applied_minor) > 0 && (
                <>
                  <dt>Se cubre con su saldo a favor</dt>
                  <dd className="text-right">− {fmt(p.credit_applied_minor)}</dd>
                </>
              )}
              <dt>{toPay > 0 ? "Falta pagar de seña" : "Seña cubierta"}</dt>
              <dd className="text-right">{fmt(toPay)}</dd>
            </>
          )}
          <dt className="col-span-2 pt-1 text-muted-foreground">
            {p.status === "confirmed" ? "El turno nuevo queda confirmado." : "El turno nuevo queda esperando el resto de la seña."}
          </dt>
        </dl>
      )}
      <FormMessage state={state} />
      {p && !loading && <SubmitButton pendingText="Cambiando…">Cambiar servicio</SubmitButton>}
    </form>
  );
}
