import { Countdown } from "@/components/site/countdown";
import { formatTime } from "@/lib/booking-format";
import { formatMoney } from "@/lib/money";
import { formatCbu, REJECT_FOR_CLIENT, type RejectReason, type TransferStatus } from "@/lib/transfer";
import { CopyButton, ReceiptForm, StartTransferButton } from "./transfer-client";

/** Lo que el cliente ve de su pago por transferencia (public.my_transfer). */
export type ClientTransfer = {
  id: string;
  status: TransferStatus;
  amount_minor: number;
  currency: string;
  account: { holder_name: string; alias?: string; cbu?: string; bank_name?: string };
  hold_until: string | null;
  submitted_at: string | null;
  resubmit_reason: string | null;
  resubmit_count: number;
  reject_reason: RejectReason | null;
  reject_note: string | null;
  refund_status: "pending" | "done" | null;
  refund_amount_minor: number | null;
  receipts: { id: string; mime: string; created_at: string }[];
  can_upload: boolean;
};

export type PaymentOptions = { mercadopago: boolean; transfer: boolean };

type Kind = "booking" | "order";
const card = "glass flex flex-col gap-3 rounded-[1.25rem] p-5 text-card-foreground";
const what = (kind: Kind) => (kind === "booking" ? "la reserva" : "el pedido");

function Row({ label, value, copy, mono = true }: { label: string; value: string; copy?: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-border/60 py-2 first:border-t-0">
      <div className="flex min-w-0 flex-col">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className={`break-all text-base text-foreground ${mono ? "font-mono" : ""}`}>{value}</span>
      </div>
      {copy && <CopyButton value={copy} label={label.toLowerCase()} />}
    </div>
  );
}

function WriteStudio({ whatsapp }: { whatsapp?: string }) {
  return whatsapp
    ? <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">escribile a la barbería por WhatsApp</a>
    : <>escribile a la barbería</>;
}

function Receipts({ t, kind, code }: { t: ClientTransfer; kind: Kind; code: string }) {
  if (t.receipts.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {t.receipts.map((r, i) => (
        <li key={r.id}>
          <a href={`/transferencia/comprobante/${r.id}?tipo=${kind}&codigo=${code}`} target="_blank" rel="noopener noreferrer"
            className="underline underline-offset-4">
            Comprobante {i + 1} ({r.mime === "application/pdf" ? "PDF" : "foto"})
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Elegir cómo pagar (T13). `mp` es el botón de Mercado Pago que ya existía. */
export function PayChoice({ options, kind, code, mp }: { options: PaymentOptions; kind: Kind; code: string; mp: React.ReactNode }) {
  if (options.mercadopago && options.transfer) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          {mp}
          <p className="text-center text-sm text-muted-foreground">Se confirma al instante.</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <StartTransferButton kind={kind} code={code} label="Pagar por transferencia" variant="outline" />
          <p className="text-center text-sm text-muted-foreground">La barbería la confirma después de verificarla.</p>
        </div>
      </div>
    );
  }
  if (options.transfer) {
    return (
      <div className="flex flex-col gap-1.5">
        <StartTransferButton kind={kind} code={code} label="Ver los datos para transferir" />
        <p className="text-center text-sm text-muted-foreground">La barbería la confirma después de verificar que la plata entró.</p>
      </div>
    );
  }
  return <>{mp}</>;
}

/**
 * El pago por transferencia, según su estado. `active`: la reserva o el pedido todavía
 * espera pago (si no, un pago esperando comprobante no se muestra).
 */
export function TransferPanel({
  t, kind, code, timezone, whatsapp, active, unverified = false, mp,
}: {
  t: ClientTransfer; kind: Kind; code: string; timezone: string; whatsapp?: string; active: boolean;
  unverified?: boolean; mp?: React.ReactNode;
}) {
  const money = (m: number) => formatMoney(m, t.currency);

  if (t.status === "verifying") {
    return (
      <section aria-labelledby="transfer" className={`${card} !border-[#d0bdad]/70`}>
        <h2 id="transfer" className="font-semibold">Verificando tu transferencia</h2>
        <p>
          Recibimos tu comprobante de {money(t.amount_minor)}. La barbería va a revisar que la plata haya entrado en su cuenta y te confirma
          {" "}{what(kind)}. {kind === "booking"
            ? (unverified ? "Todavía no la verificó: si llegás al turno, avisá en recepción." : "Tu horario está apartado.")
            : "Tus productos quedan reservados."}
        </p>
        <Receipts t={t} kind={kind} code={code} />
        {t.can_upload && (
          <details className="rounded-2xl border border-border bg-[#1a1817]/85 p-3.5">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm underline underline-offset-4">¿Te equivocaste de archivo? Agregá otro comprobante</summary>
            <div className="mt-3">
              <ReceiptForm kind={kind} code={code} transferId={t.id} label="Otro comprobante: foto, captura o PDF (el PDF hasta 3 MB)" buttonLabel="Agregar comprobante" />
            </div>
          </details>
        )}
        <p className="text-sm text-muted-foreground">Si querés cancelar o cambiar algo, <WriteStudio whatsapp={whatsapp} />.</p>
      </section>
    );
  }

  if (t.status === "awaiting_receipt" && active) {
    const concept = kind === "booking" ? `Reserva ${code}` : `Pedido ${code}`;
    return (
      <section aria-labelledby="transfer" className={`${card} !border-[#d0bdad]/70`}>
        <h2 id="transfer" className="font-semibold">Pagá por transferencia</h2>
        <p className="text-sm text-muted-foreground">Podés transferir desde cualquier banco o billetera (Mercado Pago, Naranja X, Ualá…).</p>
        {t.resubmit_reason && (
          <p role="alert" className="rounded-2xl border border-[#8d4d49] bg-status-cancel/70 p-3.5 text-sm text-status-cancel-foreground">
            La barbería te pide otro comprobante: «{t.resubmit_reason}». Subí uno nuevo antes de que venza el plazo.
          </p>
        )}
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#ceb7a4] bg-status-pending/15 p-4">
          <div className="flex flex-col">
            <span className="text-sm text-muted-foreground">Monto exacto a transferir</span>
            <span className="text-2xl font-semibold tabular-nums text-foreground">{money(t.amount_minor)}</span>
          </div>
          <CopyButton value={t.amount_minor % 100 === 0 ? String(t.amount_minor / 100) : (t.amount_minor / 100).toFixed(2).replace(".", ",")} label="monto" />
        </div>
        <div className="flex flex-col">
          {t.account.alias && <Row label="Alias" value={t.account.alias} copy={t.account.alias} />}
          {t.account.cbu && <Row label="CBU/CVU" value={formatCbu(t.account.cbu)} copy={t.account.cbu} />}
          <Row label="Titular" value={t.account.holder_name} mono={false} />
          {t.account.bank_name && <Row label="Banco" value={t.account.bank_name} mono={false} />}
          <Row label="Concepto (para que la barbería la encuentre)" value={concept} copy={concept} mono={false} />
        </div>
        {t.hold_until && (
          <p className="text-sm">
            Tenés hasta las {formatTime(t.hold_until, timezone)} para subir el comprobante (quedan <Countdown until={t.hold_until} />).
            Si no, {kind === "booking" ? "el horario se libera solo" : "el pedido se libera solo"}.
          </p>
        )}
        <ReceiptForm kind={kind} code={code} transferId={t.id} label="Comprobante: foto, captura o PDF (el PDF hasta 3 MB)" buttonLabel="Ya transferí: subir comprobante" />
        <p className="text-xs text-muted-foreground">
          Subir el comprobante no confirma {what(kind)}: la confirma la barbería cuando ve la plata en su cuenta.
        </p>
        {mp && !t.submitted_at && (
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center text-sm underline underline-offset-4">Prefiero pagar con Mercado Pago</summary>
            <div className="mt-2">{mp}</div>
          </details>
        )}
      </section>
    );
  }

  if (t.status === "rejected") {
    const why = t.reject_reason === "other" ? t.reject_note : REJECT_FOR_CLIENT[t.reject_reason ?? "other"] || t.reject_note;
    return (
      <section aria-labelledby="transfer" className={card}>
        <h2 id="transfer" className="font-semibold">La barbería rechazó tu transferencia</h2>
        {why && <p>{why}</p>}
        <p className="text-sm text-muted-foreground">Si ya transferiste, <WriteStudio whatsapp={whatsapp} /> para resolverlo.</p>
      </section>
    );
  }

  if (t.status === "confirmed") {
    return (
      <section aria-label="Pago por transferencia" className="glass flex flex-col gap-1 rounded-[1.1rem] p-5 text-sm text-card-foreground">
        <p className="font-semibold">Pagaste {money(t.amount_minor)} por transferencia</p>
        {t.refund_status === "pending" && t.refund_amount_minor && (
          <p>La barbería te va a devolver {money(t.refund_amount_minor)} por transferencia a tu cuenta.</p>
        )}
        {t.refund_status === "done" && t.refund_amount_minor && (
          <p>La barbería te devolvió {money(t.refund_amount_minor)} por transferencia.</p>
        )}
      </section>
    );
  }
  return null;
}
