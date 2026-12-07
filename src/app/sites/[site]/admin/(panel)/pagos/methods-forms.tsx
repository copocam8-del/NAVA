"use client";

import { useActionState, useState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/form/form";
import { formatCbu, normalizeCbu, validAlias, validCbu, type TransferAccount } from "@/lib/transfer";
import { saveTransferAccountAction, setPaymentMethodsAction, type PaymentsActionState } from "./actions";

const box = "flex min-h-11 items-start gap-3 rounded-2xl border border-border bg-[#1d1716]/85 p-4 text-sm text-foreground";

/** Qué medios ofrece la barbería (T1, T2). */
export function PaymentMethodsForm({
  mercadopago, transfer, mpConnected, hasAccount,
}: {
  mercadopago: boolean; transfer: boolean; mpConnected: boolean; hasAccount: boolean;
}) {
  const [state, action] = useActionState<PaymentsActionState, FormData>(setPaymentMethodsAction, undefined);
  const [mp, setMp] = useState(mercadopago);
  const [tr, setTr] = useState(transfer);
  return (
    <form action={action} className="flex flex-col gap-3">
      <label className={box}>
        <input type="checkbox" name="mercadopago" checked={mp} onChange={(e) => setMp(e.target.checked)} className="mt-0.5 size-5" />
        <span className="flex flex-col gap-1">
          <span className="font-semibold">Mercado Pago</span>
          <span>
            <strong className="font-medium">Automático:</strong> la reserva se confirma sola apenas el cliente paga. Mercado Pago cobra
            una comisión por cada pago, y la plata puede tardar en estar disponible según el plazo que elijas en tu cuenta.
          </span>
          {mp && !mpConnected && <span className="font-medium text-foreground">Todavía no está conectado: hasta que lo conectes (abajo), no se ofrece.</span>}
        </span>
      </label>
      <label className={box}>
        <input type="checkbox" name="transfer" checked={tr} disabled={!hasAccount && !tr} onChange={(e) => setTr(e.target.checked)} className="mt-0.5 size-5" />
        <span className="flex flex-col gap-1">
          <span className="font-semibold">Transferencia (alias o CBU/CVU)</span>
          <span>
            <strong className="font-medium">Sin comisión:</strong> la plata entra directo a tu cuenta (de cualquier banco o billetera:
            Naranja X, Ualá, Brubank…), y el cliente puede pagar desde la suya. Pero hay que verificar cada pago a
            mano: entrá a tu banco y fijate que la plata esté acreditada antes de confirmar. Nunca confirmes solo por el comprobante: hay
            comprobantes falsos que se ven iguales a los reales.
          </span>
          {!hasAccount && <span className="font-medium text-foreground">Para prenderla, primero cargá el alias o el CBU (abajo).</span>}
        </span>
      </label>
      {mp && tr && <p className="text-sm text-muted-foreground">Con los dos prendidos, el cliente elige cómo pagar.</p>}
      {!mp && !tr && <p className="text-sm text-status-cancel-foreground">Sin ningún medio, las reservas online y la tienda se apagan.</p>}
      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…">Guardar medios de pago</SubmitButton>
    </form>
  );
}

/** Alias/CBU y titular, con la vista de cómo lo ve el cliente (T3). */
export function TransferAccountForm({ account }: { account: TransferAccount | null }) {
  const [state, action] = useActionState<PaymentsActionState, FormData>(saveTransferAccountAction, undefined);
  const [holder, setHolder] = useState(account?.holder_name ?? "");
  const [alias, setAlias] = useState(account?.alias ?? "");
  const [cbu, setCbu] = useState(account?.cbu ? formatCbu(account.cbu) : "");
  const [bank, setBank] = useState(account?.bank_name ?? "");
  const aliasBad = alias.trim() !== "" && !validAlias(alias.trim());
  const cbuBad = cbu.trim() !== "" && !validCbu(cbu);
  const ready = holder.trim().length >= 2 && (alias.trim() || cbu.trim()) && !aliasBad && !cbuBad;
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label="Titular de la cuenta" name="holder_name" value={holder} onChange={(e) => setHolder(e.target.value)}
        maxLength={80} required autoComplete="off" hint="Como figura en el banco: el cliente lo ve antes de transferir." />
      <Field label="Alias" name="alias" value={alias} onChange={(e) => setAlias(e.target.value)} maxLength={20}
        autoComplete="off" autoCapitalize="none" spellCheck={false}
        hint={aliasBad ? "El alias tiene de 6 a 20 letras, números, puntos o guiones." : "Por ejemplo, lavalle.barber"} />
      <Field label="CBU o CVU" name="cbu" value={cbu} onChange={(e) => setCbu(e.target.value)} inputMode="numeric" maxLength={30}
        autoComplete="off"
        hint={cbuBad ? "Este CBU/CVU no es válido: revisá que estén los 22 números (puede haber uno mal escrito)." : "22 números. Conviene cargar alias y CBU."} />
      <Field label="Banco o billetera (opcional)" name="bank_name" value={bank} onChange={(e) => setBank(e.target.value)} maxLength={60}
        hint="Por ejemplo, Banco Galicia, Mercado Pago o Ualá." />

      {ready && (
        <section aria-label="Así lo ve el cliente" className="flex flex-col gap-2 rounded-2xl border border-[#d4b59d] bg-status-pending/15 p-4 text-sm">
          <p className="font-semibold text-foreground">Así lo va a ver el cliente</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            {alias.trim() && (<><dt className="text-muted-foreground">Alias</dt><dd className="break-all font-mono text-foreground">{alias.trim()}</dd></>)}
            {cbu.trim() && (<><dt className="text-muted-foreground">CBU/CVU</dt><dd className="break-all font-mono text-foreground">{formatCbu(normalizeCbu(cbu))}</dd></>)}
            <dt className="text-muted-foreground">Titular</dt><dd className="text-foreground">{holder.trim()}</dd>
            {bank.trim() && (<><dt className="text-muted-foreground">Banco</dt><dd className="text-foreground">{bank.trim()}</dd></>)}
          </dl>
          <p className="font-medium text-foreground">Revisá que esté bien: si hay un error, la plata va a otra cuenta.</p>
        </section>
      )}
      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…">Guardar datos para transferencias</SubmitButton>
    </form>
  );
}
