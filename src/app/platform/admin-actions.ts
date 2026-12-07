"use server";

import { createClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { FormState } from "@/components/form/form";
import { getUser, isPlatformAdmin } from "@/lib/auth";
import { userFacingDbError } from "@/lib/db-errors";
import { publicEnv } from "@/lib/env";
import { sessionMfa } from "@/lib/mfa";
import { reportError } from "@/lib/monitoring";
import { invitationUrl, isValidStudioSlug, MODULES } from "@/lib/platform";
import { isPlatformHost } from "@/lib/request";
import { serverSupabase } from "@/lib/supabase/server";

/**
 * Acciones de NAVA Admin (Sprint 11). Cada una vuelve a verificar: host de NAVA Admin, sesión de
 * superadministradora con el código de dos pasos. La base además lo exige en cada función
 * (app.require_platform_admin) y deja todo en la auditoría.
 */
async function guard(): Promise<string | null> {
  if (!(await isPlatformHost())) return "Esta acción solo existe en NAVA Admin.";
  const user = await getUser();
  if (!user || !(await isPlatformAdmin())) return "Solo NAVA Admin puede hacer esto.";
  if (!(await sessionMfa()).fresh) return "Volvé a confirmar con el código de tu celular.";
  return null;
}

const uuid = z.uuid();

export type CreateStudioState = (FormState & { url?: string; slug?: string; name?: string; phone?: string }) | undefined;

export async function createStudioAction(_prev: CreateStudioState, fd: FormData): Promise<CreateStudioState> {
  const denied = await guard();
  if (denied) return { error: denied };
  const name = String(fd.get("name") ?? "").trim();
  const slug = String(fd.get("slug") ?? "").trim().toLowerCase();
  const email = String(fd.get("owner_email") ?? "").trim().toLowerCase();
  const phone = String(fd.get("owner_phone") ?? "").trim();
  const plan = String(fd.get("plan") ?? "inicial");
  const trial = Number(fd.get("trial_days") ?? 14);
  if (name.length < 2 || name.length > 120) return { error: "El nombre tiene que tener entre 2 y 120 caracteres." };
  if (!isValidStudioSlug(slug)) return { error: "La dirección solo puede tener minúsculas, números y guiones (3 a 63)." };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "El email del dueño no es válido." };
  if (!Number.isInteger(trial) || trial < 0 || trial > 90) return { error: "La prueba tiene que ser de 0 a 90 días." };
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("admin_create_studio_v2", {
    p_slug: slug, p_name: name, p_owner_email: email, p_plan: plan, p_trial_days: trial,
  });
  if (error) return { error: userFacingDbError(error) };
  const r = data as { slug: string; token: string; tenant_id: string };
  revalidatePath("/", "layout");
  return { ok: "Barbería creada.", url: invitationUrl(r.slug, publicEnv().NEXT_PUBLIC_ROOT_DOMAIN, r.token), slug: r.slug, name, phone };
}

export async function newInvitationAction(_prev: CreateStudioState, fd: FormData): Promise<CreateStudioState> {
  const denied = await guard();
  if (denied) return { error: denied };
  const id = uuid.safeParse(fd.get("id"));
  const email = String(fd.get("email") ?? "").trim().toLowerCase();
  const slug = String(fd.get("slug") ?? "");
  if (!id.success || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Revisá el email." };
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("admin_new_owner_invitation", { p_tenant: id.data, p_email: email });
  if (error) return { error: userFacingDbError(error) };
  return { ok: "Link nuevo generado (el anterior ya no sirve).", url: invitationUrl(slug, publicEnv().NEXT_PUBLIC_ROOT_DOMAIN, data as string), slug, name: String(fd.get("name") ?? "") };
}

export async function suspendAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const denied = await guard();
  if (denied) return { error: denied };
  const id = uuid.safeParse(fd.get("id"));
  if (!id.success) return { error: "Barbería inexistente." };
  const supabase = await serverSupabase();
  const reactivate = fd.get("mode") === "reactivate";
  const { error } = await supabase.rpc(reactivate ? "admin_reactivate_studio" : "admin_suspend_studio",
    { p_tenant: id.data, p_reason: String(fd.get("reason") ?? "") });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath(`/estudios/${id.data}`);
  return { ok: reactivate ? "Barbería reactivada." : "Barbería suspendida: su equipo ve el aviso y queda en solo lectura." };
}

export async function setPlanAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const denied = await guard();
  if (denied) return { error: denied };
  const id = uuid.safeParse(fd.get("id"));
  if (!id.success) return { error: "Barbería inexistente." };
  const on: string[] = [], off: string[] = [];
  for (const m of MODULES) {
    const v = fd.get(`m_${m}`);
    if (v === "on") on.push(m);
    if (v === "off") off.push(m);
  }
  const trial = String(fd.get("trial_until") ?? "");
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("admin_set_plan", {
    p_tenant: id.data, p_plan: String(fd.get("plan") ?? ""), p_modules_on: on, p_modules_off: off,
    p_trial_until: /^\d{4}-\d{2}-\d{2}$/.test(trial) ? trial : null,
  });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath(`/estudios/${id.data}`);
  return { ok: "Plan guardado." };
}

export async function recordPaymentAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const denied = await guard();
  if (denied) return { error: denied };
  const id = uuid.safeParse(fd.get("id"));
  if (!id.success) return { error: "Barbería inexistente." };
  const amountText = String(fd.get("amount") ?? "").replace(/\./g, "").replace(",", ".").trim();
  const amount = Math.round(Number(amountText) * 100);
  const paidOn = String(fd.get("paid_on") ?? "");
  const covers = String(fd.get("covers_until") ?? "");
  if (!Number.isFinite(amount) || amount === 0) return { error: "Escribí el monto (por ejemplo 25000)." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || !/^\d{4}-\d{2}-\d{2}$/.test(covers)) return { error: "Elegí las fechas." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("admin_record_payment", {
    p_tenant: id.data, p_paid_on: paidOn, p_amount_minor: amount, p_method: String(fd.get("method") ?? "transferencia"),
    p_covers_until: covers, p_note: String(fd.get("note") ?? ""),
  });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath(`/estudios/${id.data}`);
  revalidatePath("/abonos");
  return { ok: "Abono cargado." };
}

/**
 * Reiniciar los dos pasos de alguien del equipo (A8). La base confirma que quien lo pide es NAVA
 * Admin con el código y que la persona es del equipo de una barbería (no de NAVA Admin); la app borra
 * sus celulares con la API de administración de Auth y la base lo deja en la auditoría.
 */
export async function resetMfaAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const denied = await guard();
  if (denied) return { error: denied };
  const user = uuid.safeParse(fd.get("user_id"));
  const reason = String(fd.get("reason") ?? "").trim();
  if (!user.success) return { error: "Persona inexistente." };
  if (fd.get("verified") !== "on") return { error: "Confirmá que verificaste su identidad." };
  if (reason.length < 3) return { error: "Escribí el motivo." };
  const supabase = await serverSupabase();
  const { error: checkError } = await supabase.rpc("admin_mfa_reset_check", { p_user: user.data });
  if (checkError) return { error: userFacingDbError(checkError) };
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) return { error: "Falta la clave de servidor para reiniciar los dos pasos." };
  const admin = createClient(publicEnv().NEXT_PUBLIC_SUPABASE_URL, key, { auth: { persistSession: false } });
  const { data: list, error: listError } = await admin.auth.admin.mfa.listFactors({ userId: user.data });
  if (listError) {
    reportError("NAVA Admin: listFactors", listError.code ?? null);
    return { error: "No pudimos leer sus celulares. Probá de nuevo." };
  }
  for (const f of list?.factors ?? []) {
    const { error } = await admin.auth.admin.mfa.deleteFactor({ userId: user.data, id: f.id });
    if (error) return { error: "No pudimos borrar uno de sus celulares. Probá de nuevo." };
  }
  const { error: logError } = await supabase.rpc("admin_log_mfa_reset", { p_user: user.data, p_reason: reason });
  if (logError) return { error: userFacingDbError(logError) };
  return { ok: "Listo: la próxima vez que entre va a tener que registrar un celular nuevo." };
}
