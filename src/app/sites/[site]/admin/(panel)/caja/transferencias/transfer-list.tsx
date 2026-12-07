import Link from "next/link";
import { StatusPill, type Status } from "@/components/cleo/ui";
import { formatDateTimeLong, formatTime } from "@/lib/booking-format";
import { formatMoney } from "@/lib/money";
import { transferLabel } from "@/lib/transfer";
import type { TransferRow } from "@/lib/transfer-data";

export function transferTone(r: Pick<TransferRow, "status" | "unverified" | "urgent">): Status {
  if (r.status === "confirmed") return "ok";
  if (r.status === "rejected" || r.unverified) return "cancel";
  if (r.status === "verifying" || r.status === "awaiting_receipt") return "pending";
  return "neutral";
}

/** Lista de transferencias (panel). Cada fila lleva al detalle, donde se decide. */
export function TransferList({ rows, timezone, show = "submitted" }: {
  rows: TransferRow[]; timezone: string; show?: "submitted" | "decided" | "refund";
}) {
  return (
    <ul className="flex flex-col divide-y divide-border">
      {rows.map((r) => (
        <li key={r.id}>
          <Link href={`/admin/caja/transferencias/${r.id}`} className="flex flex-wrap items-center justify-between gap-3 py-3 hover:bg-white/[0.02]">
            <span className="flex min-w-0 flex-col">
              <span className="font-medium text-foreground">{r.client_name}</span>
              <span className="text-sm text-foreground/85">
                {r.kind === "booking"
                  ? `Seña · ${r.service_name ?? ""}${r.starts_at ? ` · turno ${formatDateTimeLong(r.starts_at, timezone)}` : ""}`
                  : `Pedido #${r.order_code}`}
              </span>
              <span className="text-xs text-muted-foreground">
                {show === "decided" && r.decided_at ? `${r.status === "confirmed" ? "Confirmó" : "Rechazó"} ${r.decided_by_name ?? ""} · ${formatDateTimeLong(r.decided_at, timezone)}`
                  : show === "refund" && r.refund_requested_at ? `Devolución pedida el ${formatDateTimeLong(r.refund_requested_at, timezone)}`
                  : r.submitted_at ? `Comprobante subido a las ${formatTime(r.submitted_at, timezone)} · ${formatDateTimeLong(r.submitted_at, timezone)}` : ""}
              </span>
              {r.duplicate && <span className="text-sm font-medium text-status-cancel-foreground">⚠ Comprobante repetido</span>}
            </span>
            <span className="flex flex-col items-end gap-1.5">
              <span className="font-semibold tabular-nums text-foreground">
                {formatMoney(show === "refund" ? Number(r.refund_amount_minor) : Number(r.amount_minor), r.currency)}
              </span>
              <span className="flex flex-wrap justify-end gap-1.5">
                {r.urgent && r.status === "verifying" && !r.unverified && <StatusPill status="cancel">Urgente</StatusPill>}
                {show === "refund"
                  ? <StatusPill status="pending">Devolución pendiente</StatusPill>
                  : <StatusPill status={transferTone(r)}>{transferLabel(r.status, { unverified: r.unverified, resubmit: r.resubmit_count > 0 })}</StatusPill>}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
