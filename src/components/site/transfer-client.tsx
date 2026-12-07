"use client";

import { useActionState, useState } from "react";
import { ReceiptInput } from "@/components/form/receipt-input";
import { Button } from "@/components/ui/button";
import { startTransferAction, submitReceiptAction, type TransferActionState } from "@/app/sites/[site]/transfer-actions";

const errorBox = "rounded-2xl border border-[#8d4d49] bg-status-cancel/70 p-3.5 text-sm text-status-cancel-foreground";

/** "Pagar por transferencia": crea el pago (con el monto y los datos) y vuelve a la página. */
export function StartTransferButton({
  kind, code, label, variant = "default",
}: {
  kind: "booking" | "order"; code: string; label: string; variant?: "default" | "outline";
}) {
  const [state, action, pending] = useActionState<TransferActionState, FormData>(startTransferAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="code" value={code} />
      <Button type="submit" variant={variant} className="h-12 w-full text-base" disabled={pending}>
        {pending ? "Un momento…" : label}
      </Button>
      {state?.error && <p role="alert" className={errorBox}>{state.error}</p>}
    </form>
  );
}

/** Copia un dato (alias, CBU, monto, concepto) para pegarlo en la app del banco. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex h-11 min-w-24 shrink-0 items-center justify-center rounded-full border border-border bg-[#1a1516] px-4 text-sm font-medium text-foreground hover:bg-[#241d1c]"
      aria-label={`Copiar ${label}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? "¡Copiado!" : "Copiar"}
    </button>
  );
}

/** "Ya transferí: subir comprobante" (foto de la cámara o captura de hasta 10 MB, o PDF de hasta 3 MB). */
export function ReceiptForm({
  kind, code, transferId, label, buttonLabel,
}: {
  kind: "booking" | "order"; code: string; transferId: string; label: string; buttonLabel: string;
}) {
  const [state, action, pending] = useActionState<TransferActionState, FormData>(submitReceiptAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="code" value={code} />
      <input type="hidden" name="transfer_id" value={transferId} />
      <ReceiptInput label={label} maxBytes={3 * 1024 * 1024} required />
      {state?.error && <p role="alert" className={errorBox}>{state.error}</p>}
      <Button type="submit" className="h-12 w-full text-base" disabled={pending}>
        {pending ? "Subiendo…" : buttonLabel}
      </Button>
    </form>
  );
}
