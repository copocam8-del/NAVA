import "server-only";
import { cache } from "react";
import type { StaffContext } from "@/lib/auth";
import { serverSupabase } from "@/lib/supabase/server";

/**
 * Plan de la barbería (Sprint 11 · A1–A3): módulos activos, límites y uso. La base es la que valida;
 * esto es para mostrar y esconder lo que no corresponde.
 */
export type Module = "reservas" | "tienda" | "caja" | "transferencias" | "mercadopago";

export type MyPlan = {
  plan_key: string;
  plan_name: string;
  modules: Module[];
  limits: { staff: number; professionals: number; products: number; storage_mb: number };
  usage: { staff: number; professionals: number; products: number; storage_bytes: number };
  status: string;
  status_reason: string | null;
  trial_until: string | null;
  setup_done: boolean;
};

export const myPlan = cache(async (ctx: StaffContext): Promise<MyPlan | null> => {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("my_plan", { p_tenant: ctx.tenantId });
  if (error || !data) return null;
  return data as MyPlan;
});

export function hasModule(plan: MyPlan | null, m: Module): boolean {
  // Sin datos del plan no se esconde nada: la base igual valida.
  return !plan || plan.modules.includes(m);
}

export type SetupProgress = { studio: boolean; services: boolean; professionals: boolean; hours: boolean; payments: boolean; brand: boolean; done: boolean };

export async function setupProgress(ctx: StaffContext): Promise<SetupProgress | null> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("setup_progress", { p_tenant: ctx.tenantId });
  if (error || !data) return null;
  return data as SetupProgress;
}

export const SETUP_STEPS = ["studio", "services", "professionals", "hours", "payments", "brand"] as const;

export function setupCount(p: SetupProgress): { done: number; total: number } {
  return { done: SETUP_STEPS.filter((s) => p[s]).length, total: SETUP_STEPS.length };
}
