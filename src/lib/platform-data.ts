import "server-only";
import { notFound } from "next/navigation";
import { requirePlatformAdmin } from "@/lib/auth";
import { serverSupabase } from "@/lib/supabase/server";
import type { BillingState } from "@/lib/platform";

/**
 * Datos de NAVA Admin (Sprint 11). Todo sale de funciones de la base que exigen superadministradora
 * con el código de dos pasos y devuelven solo números agregados y datos del equipo de las barberías.
 */
export type Billing = { state: BillingState; paid_until: string | null; last_paid: string | null };
export type MonthNumbers = { appointments: number; new_clients: number; sales_minor: number; deposits_minor: number };

export type StudioRow = {
  id: string; slug: string; name: string; status: string; status_reason: string | null; created_at: string;
  last_used: string | null; plan_key: string; plan_name: string; trial_until: string | null;
  billing: Billing; month: MonthNumbers; currency: string;
};

export type TeamMember = {
  user_id: string; name: string; email: string; role: string; role_key: string; status: string; last_sign_in: string | null; mfa: boolean;
};

export type StudioDetail = {
  id: string; slug: string; name: string; status: string; status_reason: string | null; suspended_at: string | null;
  created_at: string; timezone: string; currency: string; last_used: string | null;
  plan: { key: string; name: string; modules_on: string[]; modules_off: string[]; trial_until: string | null; setup_done: boolean; effective: string[] };
  limits: { staff: number; professionals: number; products: number; storage_mb: number };
  usage: { staff: number; professionals: number; products: number; storage_bytes: number };
  team: TeamMember[];
  pending_invitations: number;
  activity: { month: MonthNumbers; appointments_30d: number; clients_total: number; services: number };
  payments: { mercadopago_enabled: boolean; mercadopago_connected: boolean; mercadopago_status: string | null; transfer_enabled: boolean; online_booking_enabled: boolean };
  billing: Billing;
  abonos: { paid_on: string; amount_minor: number; currency: string; method: string; covers_until: string; note: string | null }[];
  alerts: string[];
};

export type StaffHit = {
  user_id: string; email: string; name: string; last_sign_in: string | null; mfa: boolean; platform_admin: boolean;
  studios: { tenant_id: string; slug: string; name: string; role: string; role_key: string; status: string }[] | null;
};

export type AuditEntry = { at: string; action: string; actor: string | null; studio: string | null; slug: string | null; detail: Record<string, unknown> | null };

export type Plan = { key: string; name: string; modules: string[]; max_staff: number; max_professionals: number; max_products: number; storage_mb: number };

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  // La página y su marco se arman en paralelo: sin esta verificación, una persona sin permiso
  // dispararía la consulta (la base la rechaza igual) y ensuciaría los errores de «Salud».
  if (!(await requirePlatformAdmin())) notFound();
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

export const adminOverview = () => rpc<StudioRow[]>("admin_overview");
export const adminStudioDetail = (id: string) => rpc<StudioDetail>("admin_studio_detail", { p_tenant: id });
export const adminSearchStaff = (q: string) => rpc<StaffHit[]>("admin_search_staff", { p_query: q });
export const adminAuditLog = (limit = 200) => rpc<AuditEntry[]>("admin_audit_log", { p_limit: limit });

export async function listPlans(): Promise<Plan[]> {
  const supabase = await serverSupabase();
  const { data } = await supabase.from("plans").select("key, name, modules, max_staff, max_professionals, max_products, storage_mb").order("position");
  return (data ?? []) as Plan[];
}

// ---------------------------------------------------------------------------------------------
// Tablero (Sprint 12): solo agregados y eventos sin datos de clientes.
// ---------------------------------------------------------------------------------------------
export type MovementTotals = {
  appointments: number; online: number; manual: number; cancelled: number; no_shows: number;
  deposits_minor: number; sales_minor: number; new_clients: number;
};
export type Movement = {
  days: number; from: string; to: string; totals: MovementTotals; previous: MovementTotals;
  series: { day: string; appointments: number; deposits_minor: number; sales_minor: number; new_clients: number }[];
};
export type Business = {
  months: { month: string; income_minor: number; new_studios: number; lost_studios: number }[];
  status: Record<"trial" | "active" | "past_due" | "suspended" | "cancelled", number>;
  billing: { vencido: number; por_vencer: number; sin_abono: number };
};
export type RankRow = {
  id: string; slug: string; name: string; status: string; appointments: number; previous: number; orders: number;
  days_since_login: number | null; score: number; risk: string[];
};
export type ActivityRow = { at: string; kind: string; studio: string; slug: string };
export type Funnel = {
  days: number; studios: number; studio: number; services: number; professionals: number; hours: number;
  payments: number; brand: number; first_booking: number; done: number;
};
export type Health = {
  last_heartbeat: string | null; heartbeats_7d: number;
  outages: { from: string; to: string; minutes: number }[];
  last_backup: { at: string; ok: boolean; data: { step?: string | null; run_url?: string | null; size?: string | null } } | null;
  backups_7d: { ok: number; failed: number };
  errors: { what: string; count_24h: number; count_7d: number; last: string }[];
};

export const adminBusiness = (months = 12) => rpc<Business>("admin_business", { p_months: months });
export const adminMovement = (days: number, tenant: string | null) => rpc<Movement>("admin_movement", { p_days: days, p_tenant: tenant });
export const adminCalendar = (month: string, tenant: string | null) => rpc<Record<string, number>>("admin_calendar", { p_month: month, p_tenant: tenant });
export const adminRanking = (days: number) => rpc<RankRow[]>("admin_usage_ranking", { p_days: days });
export const adminActivity = (limit = 30) => rpc<ActivityRow[]>("admin_activity", { p_limit: limit });
export const adminFunnel = (days = 90) => rpc<Funnel>("admin_setup_funnel", { p_days: days });
export const adminHealth = () => rpc<Health>("admin_health");
