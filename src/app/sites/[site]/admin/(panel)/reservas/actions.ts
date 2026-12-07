"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { can, currentStaff } from "@/lib/auth";
import { userFacingDbError } from "@/lib/db-errors";
import { parseWeek } from "@/lib/fixed-times";
import { serverSupabase } from "@/lib/supabase/server";

export type SettingsState = { error?: string; ok?: string } | undefined;

const int = (min: number, max: number, msg: string) => z.coerce.number({ error: msg }).int(msg).min(min, msg).max(max, msg);

const schema = z.object({
  online_booking_enabled: z.string().nullish().transform((v) => v === "on"),
  booking_min_notice_minutes: int(0, 10080, "La anticipación mínima tiene que ser de 0 a 7 días."),
  booking_horizon_days: int(1, 365, "Se puede reservar de 1 a 365 días adelante."),
  slot_interval_minutes: z.coerce.number().refine((v) => [5, 10, 15, 20, 30, 60].includes(v), "Intervalo inválido."),
  booking_hold_minutes: int(5, 1440, "El tiempo para pagar tiene que ser de 5 minutos a 24 horas."),
  deposit_percent: int(1, 100, "La seña tiene que ser de 1 a 100%. Los servicios que no piden seña se marcan en cada servicio."),
  cancellation_window_hours: int(0, 720, "La ventana de cancelación tiene que ser de 0 a 720 horas."),
  credit_expiry_days: int(30, 365, "El saldo a favor tiene que vencer entre 30 y 365 días."),
});

/** Reglas de reservas del estudio (settings.manage). La base vuelve a validar todo. */
export async function saveBookingSettingsAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "settings.manage")) return { error: "No tenés permiso para cambiar estas reglas." };
  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Revisá los datos." };

  const supabase = await serverSupabase();
  const { error } = await supabase.from("tenant_settings").update(parsed.data).eq("tenant_id", ctx.tenantId);
  if (error) return { error: userFacingDbError(error) };
  // Sprint 10 · §10: emails automáticos (por función: la columna no se escribe directo).
  const { error: emailsError } = await supabase.rpc("set_emails_enabled", { p_tenant: ctx.tenantId, p_enabled: formData.get("emails_enabled") === "on" });
  if (emailsError) return { error: userFacingDbError(emailsError) };
  revalidatePath("/", "layout");
  return { ok: "Guardamos las reglas de reservas. Las reservas ya hechas conservan lo que se acordó." };
}

const winbackSchema = z.object({
  winback_enabled: z.string().nullish().transform((v) => v === "on"),
  winback_days: int(14, 365, "Elegí entre 14 y 365 días."),
});

/** Email «Te extrañamos» (settings.manage). Lo guarda la base con set_winback, que vuelve a validar. */
export async function saveWinbackAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "settings.manage")) return { error: "No tenés permiso para cambiar estos ajustes." };
  const parsed = winbackSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Revisá los datos." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("set_winback", {
    p_tenant: ctx.tenantId, p_enabled: parsed.data.winback_enabled, p_days: parsed.data.winback_days,
  });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/admin/reservas");
  return {
    ok: parsed.data.winback_enabled
      ? `Listo: le vamos a escribir una vez a cada clienta que no venga hace ${parsed.data.winback_days} días y no tenga turno reservado.`
      : "Listo: «Te extrañamos» quedó apagado.",
  };
}

/**
 * Horarios fijos del estudio y cómo se ofrecen los horarios (settings.manage). La base valida
 * todo (set_fixed_start_times, set_slot_mode) y decide qué horarios se ofrecen.
 * Al pasar a fijos primero se guardan las horas (la base pide al menos una); al volver a «cada X
 * minutos», primero el modo (así se pueden dejar las horas vacías).
 */
export async function saveFixedScheduleAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "settings.manage")) return { error: "No tenés permiso para cambiar estas reglas." };
  const mode = formData.get("slot_mode");
  if (mode !== "interval" && mode !== "fixed") return { error: "Elegí «cada X minutos» u «horarios fijos»." };
  const week = parseWeek((k) => formData.get(k));
  if ("error" in week) return { error: week.error };
  if (mode === "fixed" && week.times.length === 0) {
    return { error: "Para usar horarios fijos cargá al menos una hora (por ejemplo, lunes 10:00)." };
  }

  const supabase = await serverSupabase();
  const steps = mode === "fixed"
    ? [() => supabase.rpc("set_fixed_start_times", { p_tenant: ctx.tenantId, p_professional: null, p_times: week.times }),
       () => supabase.rpc("set_slot_mode", { p_tenant: ctx.tenantId, p_mode: mode })]
    : [() => supabase.rpc("set_slot_mode", { p_tenant: ctx.tenantId, p_mode: mode }),
       () => supabase.rpc("set_fixed_start_times", { p_tenant: ctx.tenantId, p_professional: null, p_times: week.times })];
  for (const step of steps) {
    const { error } = await step();
    if (error) return { error: userFacingDbError(error) };
  }
  revalidatePath("/", "layout");
  return {
    ok: mode === "fixed"
      ? "Listo: las clientas ven solo los horarios fijos. Los turnos ya reservados no cambian."
      : "Listo: los horarios se ofrecen cada X minutos dentro del horario de atención.",
  };
}

/** Horarios fijos propios de una profesional (agenda.manage, como su horario). Vacíos = los del estudio. */
export async function saveProfessionalFixedAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "agenda.manage")) return { error: "No tenés permiso para cambiar los horarios de las profesionales." };
  const pro = z.uuid().safeParse(formData.get("professional_id"));
  if (!pro.success) return { error: "Elegí una profesional." };
  const week = parseWeek((k) => formData.get(k));
  if ("error" in week) return { error: week.error };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("set_fixed_start_times", { p_tenant: ctx.tenantId, p_professional: pro.data, p_times: week.times });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/", "layout");
  return {
    ok: week.times.length > 0
      ? "Listo: esta profesional usa sus propios horarios fijos."
      : "Listo: esta profesional usa los horarios fijos del estudio.",
  };
}

const hhmm = z.string().trim().regex(/^([01]?\d|2[0-4])(?::([0-5]\d))?$/, "Escribí las horas así: 9:00, 13:30, 24:00.");
const toMinute = (v: string) => { const [h, m = "0"] = v.split(":"); return Number(h) * 60 + Number(m); };

const surchargeSchema = z.object({
  id: z.uuid().nullish().or(z.literal("").transform(() => null)),
  name: z.string().trim().max(60, "El nombre puede tener hasta 60 caracteres.").optional(),
  percent: int(1, 100, "El recargo tiene que ser de 1 a 100%."),
  start: hhmm,
  end: hhmm,
});

/**
 * Recargos por día y horario (settings.manage). La base valida y es la que los aplica al reservar
 * (app.create_appointment): las reservas ya hechas conservan lo que se acordó.
 */
export async function saveSurchargeAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "settings.manage")) return { error: "No tenés permiso para cambiar los recargos." };
  const parsed = surchargeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Revisá los datos." };
  const days = formData.getAll("days").map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7);
  if (days.length === 0) return { error: "Elegí al menos un día." };
  const start = toMinute(parsed.data.start);
  const end = toMinute(parsed.data.end);
  if (start >= end || end > 1440) return { error: "La franja tiene que empezar antes de terminar (por ejemplo, de 9:00 a 13:00, o de 19:00 a 24:00)." };
  if (start % 5 || end % 5) return { error: "Las horas van en pasos de 5 minutos." };

  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("save_surcharge", {
    p_tenant: ctx.tenantId, p_id: parsed.data.id ?? null, p_name: parsed.data.name || null,
    p_percent: parsed.data.percent, p_weekdays: days, p_start: start, p_end: end,
  });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/admin/reservas");
  return { ok: "Listo: el recargo se aplica a las reservas nuevas. Las ya hechas conservan su precio." };
}

export async function archiveSurchargeAction(formData: FormData): Promise<void> {
  const ctx = await currentStaff();
  const id = z.uuid().safeParse(formData.get("id"));
  if (!ctx || !can(ctx, "settings.manage") || !id.success) return;
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("archive_surcharge", { p_tenant: ctx.tenantId, p_id: id.data });
  if (error) console.error("archive_surcharge", userFacingDbError(error));
  revalidatePath("/admin/reservas");
}

/** Si una clienta cambia a un horario con recargo: cobrarlo en el estudio o no (settings.manage). */
export async function saveRescheduleSurchargeAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "settings.manage")) return { error: "No tenés permiso para cambiar los recargos." };
  const mode = formData.get("reschedule_surcharge");
  if (mode !== "none" && mode !== "in_studio") return { error: "Elegí si se cobra o no el recargo." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("set_reschedule_surcharge", { p_tenant: ctx.tenantId, p_mode: mode });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/admin/reservas");
  return {
    ok: mode === "in_studio"
      ? "Listo: si una clienta pasa su turno a un horario con recargo, el recargo se suma y se paga en el estudio."
      : "Listo: cambiar de horario no suma recargos.",
  };
}

const capacityValue = (v: FormDataEntryValue | null): number | null | "invalid" => {
  const s = String(v ?? "").trim();
  if (s === "") return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : "invalid";
};

/**
 * Máximo de turnos por horario (settings.manage): general (vacío = sin límite) y por día de la semana.
 * La base lo cambia bajo el mismo candado que las reservas y no deja bajarlo si hay turnos por venir
 * que lo superan.
 */
export async function saveCapacityAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "settings.manage")) return { error: "No tenés permiso para cambiar estas reglas." };
  const general = capacityValue(formData.get("max_concurrent"));
  if (general === "invalid") return { error: "El máximo de turnos por horario tiene que ser un número de 1 a 50, o vacío." };
  const days: { weekday: number; max: number }[] = [];
  for (let d = 1; d <= 7; d++) {
    const v = capacityValue(formData.get(`cap${d}`));
    if (v === "invalid") return { error: "Cada máximo por día tiene que ser un número de 1 a 50, o vacío." };
    if (v !== null) days.push({ weekday: d, max: v });
  }
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("set_booking_capacity", { p_tenant: ctx.tenantId, p_default: general, p_days: days });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/", "layout");
  return { ok: general === null && days.length === 0 ? "Listo: sin máximo de turnos por horario." : "Listo: guardamos el máximo de turnos por horario." };
}

/** «Turnos sin profesional» (settings.manage). La base pide un máximo de turnos por horario para prenderlo. */
export async function saveUnassignedAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "settings.manage")) return { error: "No tenés permiso para cambiar estas reglas." };
  const enabled = formData.get("unassigned_enabled") === "on";
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("set_unassigned_bookings", { p_tenant: ctx.tenantId, p_enabled: enabled });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/", "layout");
  return {
    ok: enabled
      ? "Listo: las clientas pueden elegir «Cualquier profesional»; esos turnos se asignan en la agenda."
      : "Listo: ya no se toman turnos sin profesional. Los que ya están siguen valiendo.",
  };
}

/** Tarjeta de fidelidad (settings.manage). La base valida todo, suma los sellos y reserva los premios. */
export async function saveLoyaltyAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "settings.manage")) return { error: "No tenés permiso para cambiar la tarjeta de fidelidad." };
  const stamps = int(2, 50, "La tarjeta se completa con 2 a 50 turnos atendidos.").safeParse(formData.get("stamps"));
  if (!stamps.success) return { error: stamps.error.issues[0]?.message };
  const rewardText = String(formData.get("reward_text") ?? "").trim();
  if (rewardText.length < 3 || rewardText.length > 120) return { error: "Escribí el premio (de 3 a 120 letras)." };
  const monthsRaw = String(formData.get("stamp_months") ?? "").trim();
  let months: number | null = null;
  if (monthsRaw !== "") {
    const m = int(1, 36, "Los sellos vencen de 1 a 36 meses (o dejalo vacío: nunca).").safeParse(monthsRaw);
    if (!m.success) return { error: m.error.issues[0]?.message };
    months = m.data;
  }
  const enabled = formData.get("enabled") === "on";
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("set_loyalty_program", {
    p_tenant: ctx.tenantId, p_enabled: enabled, p_stamps: stamps.data, p_reward_text: rewardText,
    p_stamp_months: months,
  });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/", "layout");
  return { ok: enabled ? "Listo: la tarjeta de fidelidad está prendida. Cada turno atendido suma un sello." : "Listo: guardamos la tarjeta (apagada)." };
}
