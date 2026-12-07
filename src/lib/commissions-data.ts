import "server-only";
import type { StaffContext } from "@/lib/auth";
import type { CommissionRow } from "@/lib/commission-report";
import { serverSupabase } from "@/lib/supabase/server";

/**
 * Lecturas de comisiones (con la sesión de la persona: la base decide qué ve cada una).
 * Si la base todavía no tiene la migración de comisiones, devuelven `available: false` y las
 * pantallas lo dicen en vez de romperse.
 */
const missing = (code?: string) => code === "42P01" || code === "42883" || code === "PGRST202" || code === "PGRST205";

/** % de comisión de una profesional (sin fila = 0). null si la función no está disponible. */
export async function professionalCommission(ctx: StaffContext, professionalId: string): Promise<number | null> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.from("professional_commissions").select("commission_percent")
    .eq("tenant_id", ctx.tenantId).eq("professional_id", professionalId).maybeSingle();
  if (error) {
    if (!missing(error.code)) console.error("professional_commissions", error.code);
    return null;
  }
  return data ? Number(data.commission_percent) : 0;
}

export type CommissionReport =
  | { available: true; rows: CommissionRow[] }
  | { available: false; reason: "missing" | "forbidden" };

export async function commissionReport(ctx: StaffContext, desde: string, hasta: string, professionalId: string | null): Promise<CommissionReport> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("commission_report", {
    p_tenant: ctx.tenantId, p_from: desde, p_to: hasta, p_professional: professionalId,
  });
  if (error) {
    if (missing(error.code)) return { available: false, reason: "missing" };
    if (error.code === "42501") return { available: false, reason: "forbidden" };
    throw new Error(`No se pudo cargar el reporte de comisiones: ${error.message}`);
  }
  return { available: true, rows: ((data ?? []) as CommissionRow[]).map((r) => ({ ...r, commission_percent: Number(r.commission_percent) })) };
}
