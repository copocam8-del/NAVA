"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { can, currentStaff } from "@/lib/auth";
import { userFacingDbError } from "@/lib/db-errors";
import { serverSupabase } from "@/lib/supabase/server";

export type ClosedDaysState = { error?: string; ok?: string; confirm?: number } | undefined;

const daysSchema = z.array(z.object({
  day: z.iso.date(),
  kind: z.enum(["holiday", "vacation", "day_off"]),
  note: z.string().trim().max(200, "La nota puede tener hasta 200 caracteres."),
})).max(31);

/**
 * Guarda los días cerrados del mes (agenda.manage). Si los días que se cierran tienen turnos, primero
 * avisa cuántos y pide confirmación; la base recibe esa cantidad y, si cambió, no guarda. Nunca cancela.
 */
export async function saveClosedDaysAction(_prev: ClosedDaysState, formData: FormData): Promise<ClosedDaysState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "agenda.manage")) return { error: "No tenés permiso para cerrar días." };
  const month = z.iso.date().safeParse(formData.get("month"));
  const proRaw = String(formData.get("professional") ?? "");
  const pro = proRaw === "" ? null : z.uuid().safeParse(proRaw).data ?? undefined;
  if (!month.success || pro === undefined) return { error: "Elegí el mes y a quién aplica." };
  let raw: unknown;
  try { raw = JSON.parse(String(formData.get("days") ?? "[]")); } catch { raw = null; }
  const days = daysSchema.safeParse(raw);
  if (!days.success) return { error: days.error.issues[0]?.message ?? "Revisá los días." };

  const supabase = await serverSupabase();
  const { data: count, error: countError } = await supabase.rpc("closed_days_appointments", {
    p_tenant: ctx.tenantId, p_professional: pro, p_days: days.data.map((d) => d.day),
  });
  if (countError?.code === "PGRST202") return { error: "Esta función todavía no está disponible. Mientras tanto, usá «Bloqueos»." };
  if (countError) return { error: userFacingDbError(countError) };
  const n = Number(count ?? 0);
  if (n > 0 && formData.get("confirm") !== String(n)) return { confirm: n };

  const { error } = await supabase.rpc("set_closed_days", {
    p_tenant: ctx.tenantId, p_professional: pro, p_month: month.data,
    p_days: days.data.map((d) => ({ day: d.day, kind: d.kind, note: d.note })), p_expected_appointments: n,
  });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/admin/dias-cerrados");
  revalidatePath("/admin/bloqueos");
  return {
    ok: n > 0
      ? `Listo, guardamos los días cerrados. Los ${n === 1 ? "turno de esos días sigue" : `${n} turnos de esos días siguen`} en pie: avisale a cada cliente o cancelalos desde la agenda.`
      : "Listo, guardamos los días cerrados.",
  };
}
