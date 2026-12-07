import "server-only";
import type { StaffContext } from "@/lib/auth";
import { serverSupabase } from "@/lib/supabase/server";

export type WaitlistRow = {
  id: string; client_name: string; service_name: string; professional_id: string | null; professional_name: string | null;
  created_at: string; notified_count: number; last_notified_at: string | null; booked: boolean;
};

/** Lista de espera de un día (la base decide qué ve cada una). Sin la migración, lista vacía. */
export async function waitlistForDay(ctx: StaffContext, day: string): Promise<WaitlistRow[]> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("waitlist_for_day", { p_tenant: ctx.tenantId, p_day: day });
  if (error) return [];
  return (data ?? []) as WaitlistRow[];
}
