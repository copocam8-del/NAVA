import "server-only";
import type { StaffContext } from "@/lib/auth";
import { serverSupabase } from "@/lib/supabase/server";
import type { RejectReason, TransferStatus } from "@/lib/transfer";

/** Lecturas del panel sobre transferencias (Sprint 9). La base valida los permisos. */

export type TransferRow = {
  id: string;
  status: TransferStatus;
  amount_minor: number;
  currency: string;
  submitted_at: string | null;
  hold_until: string | null;
  created_at: string;
  decided_at: string | null;
  decided_by_name: string | null;
  reject_reason: RejectReason | null;
  reject_note: string | null;
  resubmit_reason: string | null;
  resubmit_count: number;
  refund_status: "pending" | "done" | null;
  refund_amount_minor: number | null;
  refund_requested_at: string | null;
  refund_done_at: string | null;
  client_name: string;
  client_phone: string | null;
  client_profile_id: string;
  kind: "booking" | "order";
  appointment_id: string | null;
  appointment_code: string | null;
  appointment_status: string | null;
  starts_at: string | null;
  service_name: string | null;
  professional_name: string | null;
  order_id: string | null;
  order_code: string | null;
  order_status: string | null;
  account: { holder_name: string; alias?: string; cbu?: string; bank_name?: string };
  receipts_count: number;
  unverified: boolean;
  urgent: boolean;
  duplicate: boolean;
};

export type TransferDetail = TransferRow & {
  receipts: { id: string; path: string; mime: string; size_bytes: number; created_at: string; duplicates: string[] }[];
  events: { kind: string; detail: Record<string, unknown>; created_at: string; by: string | null }[];
};

export type TransfersHome = { pending: number; urgent: number; awaiting: number; refunds: number };

export async function listTransfers(ctx: StaffContext, scope: "pending" | "refunds" | "decided", days = 30): Promise<TransferRow[]> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("list_transfers", { p_tenant: ctx.tenantId, p_scope: scope, p_days: days });
  if (error) throw new Error(`No se pudieron cargar las transferencias: ${error.code}`);
  return (data ?? []) as TransferRow[];
}

export async function transferDetail(ctx: StaffContext, id: string): Promise<TransferDetail | null> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("transfer_detail", { p_tenant: ctx.tenantId, p_transfer: id });
  if (error) {
    if (error.code === "P0002") return null;
    throw new Error(`No se pudo cargar la transferencia: ${error.code}`);
  }
  return data as TransferDetail;
}

export async function transfersHome(ctx: StaffContext): Promise<TransfersHome | null> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("transfers_home", { p_tenant: ctx.tenantId });
  if (error) {
    console.error("transfers_home", error.code);
    return null;
  }
  return (data ?? null) as TransfersHome | null;
}

export type TransferState = { transfer_id: string; status: TransferStatus; unverified: boolean; refund_status: string | null };

/** Estado de la transferencia de varios turnos y pedidos (agenda, fichas, pedidos). */
export async function transferStates(
  ctx: StaffContext, appointments: string[], orders: string[] = [],
): Promise<Map<string, TransferState>> {
  const map = new Map<string, TransferState>();
  if (appointments.length === 0 && orders.length === 0) return map;
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("transfer_states", { p_tenant: ctx.tenantId, p_appointments: appointments, p_orders: orders });
  if (error) {
    console.error("transfer_states", error.code);
    return map;
  }
  for (const r of (data ?? []) as (TransferState & { appointment_id: string | null; order_id: string | null })[]) {
    map.set((r.appointment_id ?? r.order_id) as string, { transfer_id: r.transfer_id, status: r.status, unverified: r.unverified, refund_status: r.refund_status });
  }
  return map;
}
