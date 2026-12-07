"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isYmd } from "@/lib/booking-format";
import { userFacingDbError } from "@/lib/db-errors";
import { currentStudio } from "@/lib/request";
import { serverSupabase } from "@/lib/supabase/server";

export type WaitlistState = { error?: string; ok?: string } | undefined;

/** Si la base todavía no tiene la lista de espera, se dice eso (no un error técnico). */
const missing = (code?: string) => code === "42883" || code === "PGRST202";

/**
 * Anotarse en la lista de espera de un día (cliente con sesión). La base valida todo: servicio
 * online, que ese día no quede lugar y que se atienda, duplicados y el máximo de anotaciones.
 */
export async function joinWaitlistAction(_prev: WaitlistState, formData: FormData): Promise<WaitlistState> {
  const studio = await currentStudio();
  if (!studio) return { error: "Esta barbería no está disponible." };
  const service = z.uuid().safeParse(formData.get("service"));
  const proRaw = formData.get("pro");
  const pro = proRaw ? z.uuid().safeParse(proRaw) : null;
  const day = String(formData.get("day") ?? "");
  if (!service.success || (pro && !pro.success) || !isYmd(day)) return { error: "No pudimos anotarte. Volvé a elegir el día." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("join_waitlist", {
    p_slug: studio.slug, p_service: service.data, p_professional: pro?.success ? pro.data : null, p_day: day,
  });
  if (error) {
    if (missing(error.code)) return { error: "La lista de espera todavía no está disponible en esta barbería." };
    return { error: userFacingDbError(error) };
  }
  revalidatePath("/mis-turnos");
  return { ok: "Listo: te anotamos. Si se libera un horario ese día, te avisamos por email. Lo reserva la primera que llega." };
}

/** Salir de la lista de espera (desde «Mis turnos»). */
export async function leaveWaitlistAction(formData: FormData): Promise<void> {
  const studio = await currentStudio();
  const id = z.uuid().safeParse(formData.get("id"));
  if (!studio || !id.success) return;
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("leave_waitlist", { p_slug: studio.slug, p_entry: id.data });
  if (error) console.error("leave_waitlist", error.code);
  revalidatePath("/mis-turnos");
}
