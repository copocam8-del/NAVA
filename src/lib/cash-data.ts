import "server-only";
import type { StaffContext } from "@/lib/auth";
import { addDays, isYmd, ymdIn } from "@/lib/booking-format";
import { serverSupabase } from "@/lib/supabase/server";

/**
 * Lecturas de la caja (Sprint 8). Todo pasa por funciones de la base, que validan los
 * permisos (cash.read, reports.read) y deciden los números: acá solo se piden.
 */

export type CashStatus = {
  today: string;
  open: { id: string; business_date: string; opened_at: string; opened_by_name: string; opening_cash_minor: number; stale: boolean } | null;
  last_closed: { id: string; business_date: string; closed_at: string; closed_by_name: string; cash_left_minor: number; difference_minor: number } | null;
  today_closed: boolean;
  suggested_opening_minor: number;
  expected: { method: string; expected_minor: number }[] | null;
  /** Señas y ventas por transferencia verificadas hoy (no son de la caja del día). */
  transfers_today_minor: number;
  /** Lo que entró hoy por Mercado Pago online (tampoco se cuenta al cerrar). */
  online_today_minor: number;
  currency: string;
};

export type ChargeData = {
  appointment: {
    id: string; code: string; status: string; deposit_status: string; starts_at: string; service_name: string;
    professional_name: string; price_is_from: boolean; hold_expires_at: string | null; client_profile_id: string; client_name: string;
  };
  balance: {
    price_minor: number; extras_minor: number; discounts_minor: number; final_minor: number; deposit_minor: number;
    deposit_counted_minor: number; deposit_pending_minor: number; credit_applied_minor: number; collected_minor: number;
    due_minor: number; deposit_how: string | null;
  };
  adjustments: { kind: "extra" | "discount"; amount_minor: number; description: string; created_at: string; by: string }[];
  movements: { id: string; kind: string; method: string; amount_minor: number; occurred_at: string; by: string; reversal_of: string | null; reason: string | null; reversed: boolean }[];
  credit_available_minor: number;
  chargeable: boolean;
  can_charge: boolean;
  can_discount: boolean;
  currency: string;
};

export type MovementRow = {
  id: string; occurred_at: string; local_date: string; kind: string; grp: string; method: string; amount_minor: number;
  fee_minor: number | null; currency: string; session_id: string | null; session_date: string | null;
  appointment_id: string | null; appointment_code: string | null; order_id: string | null; order_code: string | null;
  client_name: string | null; service_name: string | null; professional_name: string | null; category_name: string | null;
  description: string | null; reason: string | null; has_receipt: boolean; reversed: boolean; reversal_of: string | null;
  corrects_session_id: string | null; corrects_session_date: string | null; before_cash: boolean; created_by_name: string;
  total_count: number;
};

export type CashSummary = {
  in_minor: number; out_minor: number; net_minor: number; expenses_minor: number; withdrawals_minor: number;
  result_minor: number; fees_minor: number; credit_used_minor: number; discounts_minor: number; extras_minor: number;
  credit_outstanding_minor: number; currency: string;
  by_group: { grp: string; total_minor: number; count: number }[];
  by_method: { method: string; in_minor: number; out_minor: number; net_minor: number }[];
  expenses_by_category: { name: string; total_minor: number }[];
  by_day: { date: string; in_minor: number; out_minor: number; net_minor: number }[];
};

export type PendingBalance = {
  appointment_id: string; code: string; starts_at: string; status: string; deposit_status: string;
  client_profile_id: string; client_name: string; service_name: string; professional_name: string;
  final_minor: number; collected_minor: number; due_minor: number;
};

export type SessionRow = {
  id: string; business_date: string; status: "open" | "closed"; opened_at: string; opened_by_name: string;
  opening_cash_minor: number; closed_at: string | null; closed_by_name: string | null; cash_counted_minor: number | null;
  cash_withdrawn_minor: number | null; cash_left_minor: number | null; difference_minor: number;
  adjustments_minor: number; adjustments_count: number;
};

export type SessionDetail = {
  id: string; business_date: string; status: "open" | "closed"; opened_at: string; opened_by_name: string;
  opening_cash_minor: number; expected_opening_minor: number | null; opening_note: string | null;
  closed_at: string | null; closed_by_name: string | null; closing_note: string | null;
  cash_counted_minor: number | null; cash_withdrawn_minor: number | null; cash_left_minor: number | null;
  counts: { method: string; expected_minor: number; counted_minor: number; difference_minor: number; blind: boolean }[];
  later: { id: string; kind: string; method: string; amount_minor: number; reason: string | null; occurred_at: string; session_date: string; by: string }[];
  currency: string;
};

export type CashCategory = { id: string; kind: "expense" | "withdrawal" | "income"; name: string; system_key: string | null; position: number; archived_at: string | null };

export type CashHome = {
  session: "open" | "closed" | "none" | "stale";
  to_charge_minor: number; to_charge_count: number;
  last_close_difference_minor: number | null; last_close_date: string | null;
  month_in_minor: number | null;
};

function fail(what: string, error: { code?: string; message: string }): never {
  throw new Error(`No se pudo leer ${what}: ${error.code ?? error.message}`);
}

export async function cashStatus(ctx: StaffContext): Promise<CashStatus> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("cash_status", { p_tenant: ctx.tenantId });
  if (error) fail("la caja", error);
  return data as CashStatus;
}

export async function appointmentCharge(ctx: StaffContext, id: string): Promise<ChargeData | null> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("appointment_charge", { p_tenant: ctx.tenantId, p_appointment: id });
  if (error) {
    if (error.code === "P0002") return null;
    fail("el cobro", error);
  }
  return data as ChargeData;
}

export async function listMovements(ctx: StaffContext, opts: {
  from?: string; to?: string; groups?: string[] | null; methods?: string[] | null; search?: string | null; session?: string | null;
  limit?: number; offset?: number;
}): Promise<MovementRow[]> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("list_cash_movements", {
    p_tenant: ctx.tenantId, p_from: opts.from ?? null, p_to: opts.to ?? null, p_groups: opts.groups?.length ? opts.groups : null,
    p_methods: opts.methods?.length ? opts.methods : null, p_search: opts.search || null, p_session: opts.session ?? null,
    p_limit: opts.limit ?? 200, p_offset: opts.offset ?? 0,
  });
  if (error) fail("los movimientos", error);
  return data as MovementRow[];
}

export async function cashSummary(ctx: StaffContext, from: string, to: string): Promise<CashSummary> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("cash_summary", { p_tenant: ctx.tenantId, p_from: from, p_to: to });
  if (error) fail("los totales", error);
  return data as CashSummary;
}

export async function pendingBalances(ctx: StaffContext, from: string, to: string, client?: string): Promise<PendingBalance[]> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("pending_balances", { p_tenant: ctx.tenantId, p_from: from, p_to: to, p_client: client ?? null });
  if (error) fail("los saldos", error);
  return data as PendingBalance[];
}

/** Saldo de varios turnos (agenda): vacío si la persona no ve la caja. */
export async function appointmentDues(ctx: StaffContext, ids: string[]): Promise<Map<string, { due: number; collected: number; final: number }>> {
  const out = new Map<string, { due: number; collected: number; final: number }>();
  if (ids.length === 0 || !ctx.permissions.includes("cash.read")) return out;
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("appointment_dues", { p_tenant: ctx.tenantId, p_ids: ids });
  if (error) fail("los saldos", error);
  for (const r of (data ?? []) as { appointment_id: string; due_minor: number; collected_minor: number; final_minor: number }[]) {
    out.set(r.appointment_id, { due: Number(r.due_minor), collected: Number(r.collected_minor), final: Number(r.final_minor) });
  }
  return out;
}

export async function sessionsList(ctx: StaffContext, from: string, to: string): Promise<SessionRow[]> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("cash_sessions_list", { p_tenant: ctx.tenantId, p_from: from, p_to: to });
  if (error) fail("los cierres", error);
  return data as SessionRow[];
}

export async function sessionDetail(ctx: StaffContext, id: string): Promise<SessionDetail | null> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("cash_session_detail", { p_tenant: ctx.tenantId, p_session: id });
  if (error) {
    if (error.code === "P0002" || error.code === "42501") return null;
    fail("la caja", error);
  }
  return data as SessionDetail;
}

export async function cashCategories(ctx: StaffContext, includeArchived = false): Promise<CashCategory[]> {
  const supabase = await serverSupabase();
  let q = supabase.from("cash_categories").select("id, kind, name, system_key, position, archived_at")
    .eq("tenant_id", ctx.tenantId).order("kind").order("position").order("name");
  if (!includeArchived) q = q.is("archived_at", null);
  const { data, error } = await q;
  if (error) fail("las categorías", error);
  return data as CashCategory[];
}

export async function cashHome(ctx: StaffContext): Promise<CashHome | null> {
  if (!ctx.permissions.includes("cash.read")) return null;
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("cash_home", { p_tenant: ctx.tenantId });
  if (error) fail("la caja", error);
  return data as CashHome | null;
}

/** Período de la caja: hoy por defecto; "7", "30", "mes" o desde/hasta (hasta un año). */
export function cashPeriod(q: Record<string, string | string[] | undefined>, timezone: string, fallback: "hoy" | "30" = "hoy") {
  const today = ymdIn(new Date(), timezone);
  const p = typeof q.p === "string" ? q.p : undefined;
  let desde = today, hasta = today, key: string = fallback;
  if (typeof q.desde === "string" && isYmd(q.desde) && typeof q.hasta === "string" && isYmd(q.hasta)) {
    [desde, hasta] = q.desde <= q.hasta ? [q.desde, q.hasta] : [q.hasta, q.desde];
    if (desde < addDays(hasta, -366)) desde = addDays(hasta, -366);
    key = "rango";
  } else {
    key = p && ["hoy", "7", "30", "mes"].includes(p) ? p : fallback;
    if (key === "7") desde = addDays(today, -6);
    if (key === "30") desde = addDays(today, -29);
    if (key === "mes") desde = `${today.slice(0, 7)}-01`;
  }
  return { desde, hasta, key, today, isToday: desde === today && hasta === today };
}
