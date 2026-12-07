import "server-only";
import { serverSupabase } from "@/lib/supabase/server";

/** Tarjeta de una clienta (my_loyalty / loyalty_card, 20261202000200). */
export type LoyaltyCardData = {
  stamps_required: number;
  reward_text: string;
  stamps: number;
  rewards_available: number;
  reserved_starts_at: string | null;
  next_expiry: string | null;
};

/**
 * Premio de la tarjeta de cada turno (reservado o usado): turno → texto del premio. Lo ve quien maneja la
 * agenda, cobra o ve fichas (RLS); sin permiso o sin la migración, vacío.
 */
export async function appointmentRewards(tenantId: string, ids: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  const supabase = await serverSupabase();
  const { data, error } = await supabase.from("loyalty_rewards").select("appointment_id, reward_text")
    .eq("tenant_id", tenantId).in("appointment_id", [...new Set(ids)]);
  if (error) return map;
  for (const r of (data ?? []) as { appointment_id: string; reward_text: string }[]) map.set(r.appointment_id, r.reward_text);
  return map;
}

/** La tarjeta de una clienta de la clientela del estudio (panel). null si no hay tarjeta o no hay permiso. */
export async function clientLoyaltyCard(tenantId: string, clientId: string): Promise<(LoyaltyCardData & { enabled: boolean }) | null> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("loyalty_card", { p_tenant: tenantId, p_client: clientId });
  if (error) return null;
  return ((data ?? []) as (LoyaltyCardData & { enabled: boolean })[])[0] ?? null;
}

/** La tarjeta de la clienta con sesión en este estudio (sitio). null si el estudio no la tiene prendida. */
export async function myLoyaltyCard(slug: string): Promise<LoyaltyCardData | null> {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("my_loyalty", { p_slug: slug });
  if (error) return null;
  return ((data ?? []) as LoyaltyCardData[])[0] ?? null;
}
