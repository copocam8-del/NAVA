import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { GlassCard, StatusPill } from "@/components/cleo/ui";
import { PageHeader } from "@/components/panel/panel-ui";
import { can, requireStaff } from "@/lib/auth";
import { formatDateTimeLong } from "@/lib/booking-format";
import { contactItems } from "@/lib/contact";
import { formatMoney } from "@/lib/money";
import { formatCbu, REJECT_REASONS, transferLabel } from "@/lib/transfer";
import { transferDetail } from "@/lib/transfer-data";
import { transferTone } from "../transfer-list";
import { ConfirmTransferForm, RefundDoneForm, RejectTransferForm, RequestReceiptForm } from "../transfer-forms";

export const metadata: Metadata = { title: "Transferencia" };

const EVENT: Record<string, string> = {
  started: "Eligió pagar por transferencia",
  receipt_added: "Subió un comprobante",
  submitted: "Mandó el comprobante a verificar",
  resubmit_requested: "Le pidieron otro comprobante",
  confirmed: "Confirmada",
  late_confirmed: "Confirmada (después de la hora del turno)",
  rejected: "Rechazada",
  expired: "Venció sin comprobante",
  cancelled: "Se pagó por otro medio",
  refund_requested: "Devolución pendiente",
  refund_done: "Devolución hecha",
};

/** Una transferencia: comprobantes, datos, historial y las decisiones (T7, T8, T11, T16). */
export default async function TransferPage({ params }: PageProps<"/sites/[site]/admin/caja/transferencias/[id]">) {
  const { site, id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const ctx = await requireStaff(site, `/admin/caja/transferencias/${id}`);
  if (!can(ctx, "cash.read") && !can(ctx, "payments.verify")) notFound();
  const t = await transferDetail(ctx, id);
  if (!t) notFound();
  const tz = ctx.studio.timezone;
  const money = (m: number) => formatMoney(Number(m), t.currency);
  const verify = can(ctx, "payments.verify");
  const open = t.status === "verifying" || t.status === "awaiting_receipt";
  const phoneDigits = (t.client_phone ?? "").replace(/[^\d]/g, "");
  const wa = contactItems({ whatsapp: phoneDigits }).find((c) => c.key === "whatsapp")?.href;
  const duplicates = [...new Set(t.receipts.flatMap((r) => r.duplicates))];

  return (
    <>
      <Link href="/admin/caja/transferencias" className="text-sm text-foreground underline underline-offset-4">← Transferencias</Link>
      <PageHeader title={`Transferencia de ${t.client_name}`}
        description={t.kind === "booking" ? `Seña · ${t.service_name ?? ""} con ${t.professional_name ?? ""}` : `Pedido #${t.order_code}`} />

      <GlassCard>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-3xl font-semibold tabular-nums text-foreground">{money(t.amount_minor)}</span>
          <StatusPill status={transferTone(t)}>{transferLabel(t.status, { unverified: t.unverified, resubmit: t.resubmit_count > 0 })}</StatusPill>
        </div>
        {duplicates.length > 0 && (
          <p role="alert" className="rounded-2xl border border-[#8d4d49] bg-status-cancel/70 p-3.5 text-sm text-status-cancel-foreground">
            ⚠ Este comprobante ya se usó en {duplicates.length === 1 ? "la reserva o pedido" : "las reservas o pedidos"} {duplicates.join(", ")}.
            Revisá bien tu cuenta antes de confirmar.
          </p>
        )}
        {t.unverified && (
          <p role="alert" className="rounded-2xl border border-[#8d4d49] bg-status-cancel/70 p-3.5 text-sm text-status-cancel-foreground">
            Llegó la hora del turno sin verificar. Si la plata entró, todavía podés confirmarla; si no, rechazala.
          </p>
        )}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Cliente</dt>
          <dd className="text-foreground">
            {t.client_name}
            {t.client_phone && <> · {wa ? <a href={wa} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">{t.client_phone}</a> : t.client_phone}</>}
          </dd>
          {t.kind === "booking" ? (
            <>
              <dt className="text-muted-foreground">Turno</dt>
              <dd>
                {t.appointment_id
                  ? <Link href={`/admin/turnos/${t.appointment_id}`} className="underline underline-offset-4">{t.appointment_code}</Link>
                  : null}
                {t.starts_at ? ` · ${formatDateTimeLong(t.starts_at, tz)}` : ""}
              </dd>
            </>
          ) : (
            <>
              <dt className="text-muted-foreground">Pedido</dt>
              <dd>{t.order_id ? <Link href={`/admin/pedidos/${t.order_id}`} className="underline underline-offset-4">#{t.order_code}</Link> : null}</dd>
            </>
          )}
          <dt className="text-muted-foreground">Transfirió a</dt>
          <dd className="text-foreground">
            {[t.account.alias, t.account.cbu && formatCbu(t.account.cbu)].filter(Boolean).join(" · ")} ({t.account.holder_name}
            {t.account.bank_name ? `, ${t.account.bank_name}` : ""})
          </dd>
          {t.submitted_at && (<><dt className="text-muted-foreground">Comprobante</dt><dd>{formatDateTimeLong(t.submitted_at, tz)}</dd></>)}
          {t.resubmit_reason && (<><dt className="text-muted-foreground">Le pidieron otro</dt><dd>«{t.resubmit_reason}»</dd></>)}
          {t.status === "awaiting_receipt" && t.hold_until && (
            <><dt className="text-muted-foreground">Tiene hasta</dt><dd>{formatDateTimeLong(t.hold_until, tz)} para subir uno nuevo</dd></>
          )}
          {t.decided_at && (
            <><dt className="text-muted-foreground">{t.status === "confirmed" ? "Confirmó" : "Rechazó"}</dt>
              <dd>{t.decided_by_name} · {formatDateTimeLong(t.decided_at, tz)}</dd></>
          )}
          {t.reject_reason && (
            <><dt className="text-muted-foreground">Motivo</dt><dd>{REJECT_REASONS[t.reject_reason]}{t.reject_note ? `: ${t.reject_note}` : ""}</dd></>
          )}
        </dl>
      </GlassCard>

      <GlassCard title={`Comprobantes (${t.receipts.length})`}>
        {t.receipts.length === 0 ? <p className="text-sm text-muted-foreground">Todavía no subió ninguno.</p> : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {t.receipts.map((r, i) => {
              const href = `/admin/caja/transferencias/comprobante/${r.id}`;
              return (
                <li key={r.id} className="flex flex-col gap-2 rounded-2xl border border-border bg-[#1d1716]/85 p-3">
                  {r.mime.startsWith("image/") && (
                    <a href={href} target="_blank" rel="noopener noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={href} alt={`Comprobante ${i + 1}`} className="max-h-96 w-full rounded-xl object-contain" />
                    </a>
                  )}
                  <a href={href} target="_blank" rel="noopener noreferrer" className="text-sm underline underline-offset-4">
                    Comprobante {i + 1} ({r.mime === "application/pdf" ? "PDF, se descarga" : "foto"}) · {formatDateTimeLong(r.created_at, tz)}
                  </a>
                  {r.duplicates.length > 0 && <span className="text-sm font-medium text-status-cancel-foreground">Repetido: ya se usó en {r.duplicates.join(", ")}</span>}
                </li>
              );
            })}
          </ul>
        )}
        {t.receipts.some((r) => r.mime === "application/pdf") && (
          <p className="text-sm text-muted-foreground">Los PDF se descargan. Si tienen links adentro, no los toques: un comprobante nunca necesita que entres a ningún lado.</p>
        )}
      </GlassCard>

      {open && verify && t.status === "verifying" && (
        <GlassCard title="¿Entró la plata?">
          <ConfirmTransferForm id={t.id} amountMinor={Number(t.amount_minor)} amountLabel={money(t.amount_minor)} clientName={t.client_name} />
        </GlassCard>
      )}
      {open && verify && t.status === "verifying" && !t.unverified && (
        <GlassCard title="El comprobante no sirve">
          <RequestReceiptForm id={t.id} />
        </GlassCard>
      )}
      {open && verify && (
        <GlassCard title="No entró la plata">
          <RejectTransferForm id={t.id} kind={t.kind} />
        </GlassCard>
      )}
      {open && !verify && (
        <p className="rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm">Confirmar o rechazar lo hacen el dueño o el encargado.</p>
      )}

      {t.refund_status === "pending" && t.refund_amount_minor && (
        <GlassCard title="Devolución pendiente">
          {can(ctx, "cash.manage")
            ? <RefundDoneForm id={t.id} amountLabel={money(t.refund_amount_minor)} />
            : <p className="text-sm">Hay que devolverle {money(t.refund_amount_minor)} por transferencia.</p>}
        </GlassCard>
      )}
      {t.refund_status === "done" && t.refund_amount_minor && (
        <p className="rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm">
          Se le devolvieron {money(t.refund_amount_minor)} por transferencia{t.refund_done_at ? ` el ${formatDateTimeLong(t.refund_done_at, tz)}` : ""}.
        </p>
      )}

      <GlassCard title="Historial">
        <ol className="flex flex-col gap-1.5 text-sm">
          {t.events.map((e, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-2">
              <span className="text-foreground">
                {EVENT[e.kind] ?? e.kind}
                {typeof e.detail.reason === "string" && e.kind === "resubmit_requested" ? `: «${e.detail.reason}»` : ""}
                {e.by ? ` · ${e.by === "client" ? "el cliente" : e.by}` : ""}
              </span>
              <span className="text-muted-foreground">{formatDateTimeLong(e.created_at, tz)}</span>
            </li>
          ))}
        </ol>
      </GlassCard>
    </>
  );
}
