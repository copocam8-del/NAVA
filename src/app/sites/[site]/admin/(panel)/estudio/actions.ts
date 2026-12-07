"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormState } from "@/components/form/form";
import { can, currentStaff } from "@/lib/auth";
import { userFacingDbError } from "@/lib/db-errors";
import { serverSupabase } from "@/lib/supabase/server";
import { safeNext } from "@/lib/validation";

/**
 * Datos de la barbería (Sprint 11 · A10): nombre visible, descripción y contacto. Paso 1 del asistente.
 * La base vuelve a validar (RLS: settings.manage y barbería operativa).
 */
const opt = (max: number, msg: string) => z.string().trim().max(max, msg).optional().transform((v) => v || undefined);

const schema = z.object({
  display_name: z.string().trim().min(2, "El nombre tiene que tener al menos 2 letras.").max(120, "El nombre puede tener hasta 120 caracteres."),
  description: opt(2000, "La descripción puede tener hasta 2000 caracteres."),
  whatsapp: opt(30, "El WhatsApp no es válido.").refine((v) => !v || /^\+?[0-9 ()-]{8,30}$/.test(v), "El WhatsApp no es válido: solo números (con código de área)."),
  phone: opt(30, "El teléfono no es válido.").refine((v) => !v || /^\+?[0-9 ()-]{6,30}$/.test(v), "El teléfono no es válido."),
  address: opt(200, "La dirección puede tener hasta 200 caracteres."),
  instagram: opt(31, "El Instagram no es válido.").refine((v) => !v || /^@?[A-Za-z0-9._]{1,30}$/.test(v), "El Instagram no es válido (sin espacios)."),
  email: opt(254, "El email no es válido.").refine((v) => !v || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), "El email no es válido."),
});

export async function saveStudioDataAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "settings.manage")) return { error: "No tenés permiso para cambiar los datos de la barbería." };
  const parsed = schema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Revisá los datos." };
  const d = parsed.data;
  const supabase = await serverSupabase();
  const { data: current } = await supabase.from("tenant_settings").select("contact").eq("tenant_id", ctx.tenantId).single();
  // Se conservan otras claves que pudiera tener el contacto; las de este formulario se reemplazan.
  const contact: Record<string, unknown> = { ...((current?.contact as Record<string, unknown>) ?? {}) };
  for (const k of ["whatsapp", "phone", "address", "instagram", "email"] as const) {
    if (d[k]) contact[k] = k === "instagram" ? d[k]!.replace(/^@/, "") : d[k];
    else delete contact[k];
  }
  const { error } = await supabase.from("tenant_settings")
    .update({ display_name: d.display_name, description: d.description ?? null, contact })
    .eq("tenant_id", ctx.tenantId);
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/", "layout");
  const next = fd.get("next");
  if (typeof next === "string" && next) redirect(safeNext(next, "/admin/estudio"));
  return { ok: "Guardamos los datos de la barbería." };
}

/** «Listo, no mostrar más» del asistente (o volver a mostrarlo). */
export async function setSetupDoneAction(fd: FormData): Promise<void> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "settings.manage")) return;
  const supabase = await serverSupabase();
  await supabase.rpc("set_setup_done", { p_tenant: ctx.tenantId, p_done: fd.get("done") === "1" });
  revalidatePath("/admin", "layout");
  redirect(fd.get("done") === "1" ? "/admin" : "/admin/bienvenida");
}
