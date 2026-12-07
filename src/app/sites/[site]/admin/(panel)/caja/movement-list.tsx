import { Paperclip } from "lucide-react";
import Link from "next/link";
import { StatusPill } from "@/components/cleo/ui";
import { formatDayShort, formatTime } from "@/lib/booking-format";
import type { MovementRow } from "@/lib/cash-data";
import { METHOD_LABEL, movementTitle } from "@/lib/cash-labels";
import { formatMoney } from "@/lib/money";

/** Monto con signo: "+ $ 5.000" / "− $ 2.000". */
export function SignedMoney({ minor, currency, muted }: { minor: number; currency: string; muted?: boolean }) {
  const n = Number(minor);
  return (
    <span className={`tabular-nums whitespace-nowrap ${muted ? "text-muted-foreground" : "text-foreground"} ${n < 0 ? "" : "font-medium"}`}>
      {n < 0 ? "− " : "+ "}{formatMoney(Math.abs(n), currency)}
    </span>
  );
}

/** Lista de movimientos del libro (celular primero: una tarjeta por fila). */
export function MovementList({ rows, timezone, showDate }: { rows: MovementRow[]; timezone: string; showDate?: boolean }) {
  return (
    <ul className="flex flex-col divide-y divide-border glass rounded-[1.1rem]">
      {rows.map((m) => {
        const what = [
          m.client_name,
          m.appointment_code ? `turno ${m.appointment_code}` : m.order_code ? `pedido #${m.order_code}` : null,
          m.category_name,
          m.description,
          m.reason,
        ].filter(Boolean).join(" · ");
        return (
          <li key={m.id}>
            <Link href={`/admin/caja/movimientos/${m.id}`} className="flex items-start justify-between gap-3 p-3.5 hover:bg-[#241d1c]/60">
              <span className="flex min-w-0 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                  {movementTitle(m)}
                  {m.reversed && <StatusPill status="cancel">Anulado</StatusPill>}
                  {m.method === "client_credit" && <StatusPill status="neutral">No suma a la caja</StatusPill>}
                  {m.before_cash && <StatusPill status="neutral">Anterior a la caja</StatusPill>}
                  {m.has_receipt && <Paperclip aria-label="Con comprobante" className="size-4 text-muted-foreground" />}
                </span>
                {what && <span className="truncate text-sm text-foreground/85">{what}</span>}
                <span className="text-xs text-muted-foreground">
                  {showDate ? `${formatDayShort(m.local_date)} ` : ""}{formatTime(m.occurred_at, timezone)} · {METHOD_LABEL[m.method] ?? m.method} · {m.created_by_name}
                  {m.fee_minor ? ` · comisión ${formatMoney(Number(m.fee_minor), m.currency)}` : ""}
                  {m.corrects_session_date ? ` · corrige la caja del ${formatDayShort(m.corrects_session_date)}` : ""}
                </span>
              </span>
              <SignedMoney minor={m.amount_minor} currency={m.currency} muted={m.method === "client_credit"} />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
