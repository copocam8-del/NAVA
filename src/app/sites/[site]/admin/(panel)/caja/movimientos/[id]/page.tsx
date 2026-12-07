import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { GlassCard, StatusPill } from "@/components/cleo/ui";
import { PageHeader } from "@/components/panel/panel-ui";
import { can, requireStaff } from "@/lib/auth";
import { formatDateTimeLong, formatDayShort } from "@/lib/booking-format";
import { METHOD_LABEL, movementTitle } from "@/lib/cash-labels";
import { formatMoney } from "@/lib/money";
import { serverSupabase } from "@/lib/supabase/server";
import { AttachReceiptForm, ReverseForm } from "../../cash-forms";
import { SignedMoney } from "../../movement-list";

export const metadata: Metadata = { title: "Movimiento de caja" };

type Row = {
  id: string; kind: string; method: string; amount_minor: number; currency: string; fee_minor: number | null;
  occurred_at: string; local_date: string; session_id: string | null; appointment_id: string | null; order_id: string | null;
  category_id: string | null; description: string | null; reason: string | null; receipt_date: string | null;
  reversal_of: string | null; corrects_session_id: string | null; before_cash: boolean; created_by: string | null; transfer_payment_id: string | null;
};

const REVERSIBLE = new Set(["appointment_payment", "income", "expense", "withdrawal"]);

/** Detalle de un movimiento: de qué es, quién, comprobante y "Anular" (cash.close). */
export default async function MovementPage({ params }: PageProps<"/sites/[site]/admin/caja/movimientos/[id]">) {
  const { site, id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const ctx = await requireStaff(site, `/admin/caja/movimientos/${id}`);
  if (!can(ctx, "cash.read")) notFound();
  const tz = ctx.studio.timezone;
  const supabase = await serverSupabase();
  // RLS: solo cash.read de la propia barbería.
  const { data } = await supabase.from("cash_movements")
    .select("id, kind, method, amount_minor, currency, fee_minor, occurred_at, local_date, session_id, appointment_id, order_id, category_id, description, reason, receipt_date, reversal_of, corrects_session_id, before_cash, created_by, transfer_payment_id")
    .eq("tenant_id", ctx.tenantId).eq("id", id).maybeSingle();
  const m = data as Row | null;
  if (!m) notFound();
  // La recepción ve solo lo de hoy (el resto, el dueño y el encargado).
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
  if (!can(ctx, "reports.read") && m.local_date !== today) notFound();

  const [{ data: rev }, { data: receipt }, { data: cat }, { data: appt }, { data: order }, { data: by }, { data: sess }, { data: orig }] = await Promise.all([
    supabase.from("cash_movements").select("id, reason, occurred_at").eq("tenant_id", ctx.tenantId).eq("reversal_of", m.id).maybeSingle(),
    supabase.from("cash_receipts").select("mime, created_at").eq("tenant_id", ctx.tenantId).eq("movement_id", m.id).maybeSingle(),
    m.category_id ? supabase.from("cash_categories").select("name, system_key").eq("id", m.category_id).maybeSingle() : Promise.resolve({ data: null }),
    m.appointment_id ? supabase.from("appointments").select("id, code, service_name, starts_at").eq("id", m.appointment_id).maybeSingle() : Promise.resolve({ data: null }),
    m.order_id ? supabase.from("orders").select("id, code").eq("id", m.order_id).maybeSingle() : Promise.resolve({ data: null }),
    m.created_by ? supabase.from("profiles").select("full_name").eq("id", m.created_by).maybeSingle() : Promise.resolve({ data: null }),
    m.session_id ? supabase.from("cash_sessions").select("id, business_date, status").eq("id", m.session_id).maybeSingle() : Promise.resolve({ data: null }),
    m.reversal_of ? supabase.from("cash_movements").select("id, kind, method, amount_minor").eq("id", m.reversal_of).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const a = appt as { id: string; code: string; service_name: string; starts_at: string } | null;
  const o = order as { id: string; code: string } | null;
  const c = cat as { name: string; system_key: string | null } | null;
  const s = sess as { id: string; business_date: string; status: string } | null;
  const r = rev as { id: string; reason: string; occurred_at: string } | null;
  const og = orig as { id: string; kind: string; method: string; amount_minor: number } | null;
  const reversible = REVERSIBLE.has(m.kind) && m.session_id && !r && !c?.system_key;

  return (
    <>
      <Link href="/admin/caja/movimientos" className="text-sm text-foreground underline underline-offset-4">← Movimientos</Link>
      <PageHeader title={movementTitle(m)} description={formatDateTimeLong(m.occurred_at, tz)} />
      <GlassCard>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[1.6rem] font-semibold"><SignedMoney minor={m.amount_minor} currency={m.currency} /></span>
          {r && <StatusPill status="cancel">Anulado</StatusPill>}
          {m.method === "client_credit" && <StatusPill status="neutral">No suma a la caja</StatusPill>}
          {m.before_cash && <StatusPill status="neutral">Anterior a la caja</StatusPill>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Medio</dt><dd>{METHOD_LABEL[m.method] ?? m.method}</dd>
          {m.fee_minor != null && (<><dt className="text-muted-foreground">Comisión</dt><dd>{formatMoney(Number(m.fee_minor), m.currency)} (neto {formatMoney(Number(m.amount_minor) - Number(m.fee_minor), m.currency)})</dd></>)}
          {c && (<><dt className="text-muted-foreground">Categoría</dt><dd>{c.name}</dd></>)}
          {m.description && (<><dt className="text-muted-foreground">Descripción</dt><dd>{m.description}</dd></>)}
          {m.reason && (<><dt className="text-muted-foreground">Motivo</dt><dd>{m.reason}</dd></>)}
          {m.receipt_date && (<><dt className="text-muted-foreground">Fecha del comprobante</dt><dd>{formatDayShort(m.receipt_date)}</dd></>)}
          {a && (<><dt className="text-muted-foreground">Turno</dt><dd><Link href={`/admin/turnos/${a.id}`} className="underline underline-offset-4">{a.code}</Link> · {a.service_name} · {formatDateTimeLong(a.starts_at, tz)}</dd></>)}
          {o && (<><dt className="text-muted-foreground">Pedido</dt><dd><Link href={`/admin/pedidos/${o.id}`} className="underline underline-offset-4">#{o.code}</Link></dd></>)}
          {m.transfer_payment_id && (<><dt className="text-muted-foreground">Transferencia</dt><dd><Link href={`/admin/caja/transferencias/${m.transfer_payment_id}`} className="underline underline-offset-4">Ver comprobante y quién la confirmó</Link></dd></>)}
          {og && (<><dt className="text-muted-foreground">Anula</dt><dd><Link href={`/admin/caja/movimientos/${og.id}`} className="underline underline-offset-4">{movementTitle(og)} · {formatMoney(Math.abs(Number(og.amount_minor)), m.currency)}</Link></dd></>)}
          {s && (<><dt className="text-muted-foreground">Caja</dt><dd>
            {can(ctx, "reports.read") ? <Link href={`/admin/caja/cierres/${s.id}`} className="underline underline-offset-4">del {formatDayShort(s.business_date)}</Link> : `del ${formatDayShort(s.business_date)}`}
            {s.status === "closed" ? " (cerrada)" : " (abierta)"}
          </dd></>)}
          {!s && !m.before_cash && (<><dt className="text-muted-foreground">Caja</dt><dd>Online: no se cuenta al cerrar</dd></>)}
          <dt className="text-muted-foreground">Registró</dt><dd>{(by as { full_name: string | null } | null)?.full_name || (m.created_by ? "Alguien del equipo" : "NAVA (automático)")}</dd>
        </dl>
        {r && <p className="rounded-2xl border border-[#8d4d49] bg-status-cancel/40 p-3.5 text-sm">Anulado el {formatDateTimeLong(r.occurred_at, tz)}: «{r.reason}». <Link href={`/admin/caja/movimientos/${r.id}`} className="underline underline-offset-4">Ver la anulación</Link></p>}
      </GlassCard>

      {receipt ? (
        <GlassCard title="Comprobante">
          <a href={`/admin/caja/comprobante/${m.id}`} target="_blank" rel="noopener noreferrer" className="w-fit underline underline-offset-4">
            Ver el comprobante ({(receipt as { mime: string }).mime === "application/pdf" ? "PDF" : "foto"})
          </a>
        </GlassCard>
      ) : (can(ctx, "cash.expenses") || can(ctx, "cash.manage")) && !["reversal", "credit_used"].includes(m.kind) && !["mercadopago_online", "client_credit"].includes(m.method) ? (
        <details className="glass rounded-[1.1rem] p-5">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Agregar comprobante</summary>
          <div className="mt-3"><AttachReceiptForm id={m.id} /></div>
        </details>
      ) : null}

      {reversible && can(ctx, "cash.close") && (
        <details className="glass rounded-[1.1rem] p-5">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Anular este movimiento</summary>
          <div className="mt-3"><ReverseForm id={m.id} /></div>
        </details>
      )}
    </>
  );
}
