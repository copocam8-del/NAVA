import "server-only";
import type { StaffContext } from "@/lib/auth";
import { serverSupabase } from "@/lib/supabase/server";

/** Datos de la barbería para el formulario (Sprint 11 · A10). */
export async function loadStudioData(ctx: StaffContext) {
  const supabase = await serverSupabase();
  const { data } = await supabase.from("tenant_settings").select("display_name, description, contact").eq("tenant_id", ctx.tenantId).single();
  const c = ((data?.contact as Record<string, unknown>) ?? {}) as Record<string, string | undefined>;
  return {
    display_name: (data?.display_name as string | null) || ctx.studio.name,
    description: (data?.description as string | null) ?? "",
    whatsapp: c.whatsapp ?? "", phone: c.phone ?? "", address: c.address ?? "",
    instagram: c.instagram ? `@${c.instagram}` : "", email: c.email ?? "",
  };
}
