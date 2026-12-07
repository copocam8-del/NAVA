"use client";

import { useActionState, useState } from "react";
import { FormMessage, type FormState, SubmitButton } from "@/components/form/form";
import { useOnline } from "@/components/form/use-online";
import { Label } from "@/components/ui/label";
import { REJECT_REASONS, type RejectReason } from "@/lib/transfer";
import { confirmTransferAction, refundDoneAction, rejectTransferAction, requestReceiptAction } from "./actions";

const textarea = "min-h-20 w-full rounded-xl border border-input/80 bg-[#141010]/80 p-3 text-base text-foreground";
const chipOn = "champagne border-transparent font-semibold text-primary-foreground";
const chipOff = "border-[#4a3f3c] bg-[#1a1516]/85 text-foreground hover:bg-[#241d1c]";

export function ConfirmTransferForm({ id, amountMinor, amountLabel, clientName }: {
  id: string; amountMinor: number; amountLabel: string; clientName: string;
}) {
  const [state, action] = useActionState<FormState, FormData>(confirmTransferAction, undefined);
  const online = useOnline();
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="expected_amount" value={amountMinor} />
      <p className="rounded-2xl border border-[#d4b59d] bg-status-pending/15 p-3.5 text-sm text-foreground">
        Abrí tu banco y buscá <strong>{amountLabel}</strong> de <strong>{clientName}</strong>. El comprobante solo no alcanza.
      </p>
      <label className="flex min-h-11 items-start gap-3 text-sm text-foreground">
        <input type="checkbox" name="seen" required className="mt-0.5 size-5" />
        <span>Vi la plata acreditada en mi cuenta.</span>
      </label>
      <FormMessage state={state} />
      {online
        ? <SubmitButton pendingText="Confirmando…">Ya vi la plata en mi cuenta: confirmar</SubmitButton>
        : <p role="alert" className="text-sm font-medium text-destructive">Necesitás conexión para confirmar.</p>}
    </form>
  );
}

export function RequestReceiptForm({ id }: { id: string }) {
  const [state, action] = useActionState<FormState, FormData>(requestReceiptAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <div className="flex flex-col gap-2">
        <Label htmlFor="resubmit-reason">Qué le decís a la clienta</Label>
        <textarea id="resubmit-reason" name="reason" required minLength={3} maxLength={200} className={textarea}
          placeholder="Por ejemplo: la foto está cortada y no se ve el monto" />
        <p className="text-sm text-muted-foreground">
          Lo ve en su reserva o pedido. Tiene el tiempo para pagar del estudio para subir uno nuevo; si no, vence.
        </p>
      </div>
      <FormMessage state={state} />
      <SubmitButton variant="outline" pendingText="Enviando…">Pedir otro comprobante</SubmitButton>
    </form>
  );
}

export function RejectTransferForm({ id, kind }: { id: string; kind: "booking" | "order" }) {
  const [state, action] = useActionState<FormState, FormData>(rejectTransferAction, undefined);
  const [reason, setReason] = useState<RejectReason | "">("");
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="reason" value={reason} />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium text-foreground">Motivo (la clienta lo ve)</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(REJECT_REASONS) as RejectReason[]).map((r) => (
            <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)}
              className={`min-h-11 rounded-full border px-4 text-sm ${reason === r ? chipOn : chipOff}`}>
              {REJECT_REASONS[r]}
            </button>
          ))}
        </div>
      </fieldset>
      {reason && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="reject-note">{reason === "other" ? "Contale qué pasó" : "Algo más para la clienta (opcional)"}</Label>
          <textarea id="reject-note" name="note" required={reason === "other"} maxLength={200} className={textarea} />
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        {kind === "booking" ? "La reserva se cancela y el horario queda libre." : "El pedido se cancela y los productos vuelven a la tienda."}
        {" "}Si la plata sí llegó (por ejemplo, con otro monto), arreglá la devolución con la clienta: no entra a la caja.
      </p>
      <FormMessage state={state} />
      <SubmitButton variant="outline" pendingText="Rechazando…">Rechazar la transferencia</SubmitButton>
    </form>
  );
}

export function RefundDoneForm({ id, amountLabel }: { id: string; amountLabel: string }) {
  const [state, action] = useActionState<FormState, FormData>(refundDoneAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <p className="text-sm text-foreground">
        Transferile <strong>{amountLabel}</strong> a la clienta desde tu banco (pedile su alias o CBU) y después marcalo acá: la caja lo
        anota como devolución por transferencia.
      </p>
      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…">Ya devolví {amountLabel}</SubmitButton>
    </form>
  );
}
