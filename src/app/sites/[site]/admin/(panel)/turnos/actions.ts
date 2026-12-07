"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { can, currentStaff } from "@/lib/auth";
import { localToInstant } from "@/lib/booking-format";
import { isStudioMethod } from "@/lib/cash-labels";
import { userFacingDbError } from "@/lib/db-errors";
import { formatMoney } from "@/lib/money";
import { serverSupabase } from "@/lib/supabase/server";
import { fullNameSchema, phoneSchema, safeNext } from "@/lib/validation";

export type TurnoState = {
  error?: string;
  /** Reprogramar: el horario nuevo tiene un recargo que se paga en el estudio; hay que confirmarlo. */
  surcharge?: { due: number; text: string };
} | undefined;

const uuid = z.uuid();

/**
 * Turno manual (WhatsApp). Siempre con seña (B11): cobrada (cualquier medio del estudio,
 * requiere cash.manage y la caja abierta) → confirmado; si no, esperando pago. La base
 * vuelve a validar permisos, horario y superposición.
 */
export async function createManualBookingAction(_prev: TurnoState, formData: FormData): Promise<TurnoState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "agenda.manage")) return { error: "No tenés permiso para cargar turnos." };

  const service = uuid.safeParse(formData.get("service"));
  const pro = uuid.safeParse(formData.get("professional"));
  if (!service.success) return { error: "Elegí el servicio." };
  if (!pro.success) return { error: "Elegí la profesional." };

  const startsAt = localToInstant(String(formData.get("date") ?? ""), String(formData.get("time") ?? ""), ctx.studio.timezone);
  if (!startsAt) return { error: "Elegí el día y la hora." };

  const payment = String(formData.get("payment") ?? "pending");
  if (payment !== "pending" && !isStudioMethod(payment)) return { error: "Elegí cómo queda la seña." };
  if (payment !== "pending" && !can(ctx, "cash.manage")) return { error: "No tenés permiso para registrar cobros." };

  let clientId: string | null = null;
  let newName: string | null = null;
  let newPhone: string | null = null;
  if (formData.get("client_mode") === "existing") {
    const c = uuid.safeParse(formData.get("client_id"));
    if (!c.success) return { error: "Elegí la clienta." };
    clientId = c.data;
  } else {
    const n = fullNameSchema.safeParse(formData.get("new_name"));
    if (!n.success) return { error: "Ingresá el nombre de la clienta." };
    const p = phoneSchema.safeParse(formData.get("new_phone"));
    if (!p.success) return { error: "Ingresá un teléfono válido de la clienta." };
    newName = n.data;
    newPhone = p.data;
  }
  const note = String(formData.get("note") ?? "").trim();
  if (note.length > 300) return { error: "La nota puede tener hasta 300 caracteres." };

  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("create_manual_booking", {
    p_tenant: ctx.tenantId,
    p_client_profile: clientId,
    p_new_client_name: newName,
    p_new_client_phone: newPhone,
    p_service: service.data,
    p_professional: pro.data,
    p_starts_at: startsAt,
    p_force_outside_hours: formData.get("force") === "on",
    p_paid_offline_method: payment === "pending" ? null : payment,
    p_note: note || null,
  });
  if (error) return { error: userFacingDbError(error) };
  const id = (data as { appointment_id: string }[])[0]?.appointment_id;
  revalidatePath("/admin/turnos");
  redirect(`/admin/turnos/${id}`);
}

export async function cancelUnpaidAction(formData: FormData): Promise<void> {
  const ctx = await currentStaff();
  const id = uuid.safeParse(formData.get("id"));
  if (!ctx || !can(ctx, "agenda.manage") || !id.success) return;
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 200);
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("cancel_unpaid_booking", { p_appointment: id.data, p_reason: reason || null });
  if (error) console.error("cancel_unpaid_booking", userFacingDbError(error));
  revalidatePath(`/admin/turnos/${id.data}`);
}

// ---------------------------------------------------------------------------
// Sprint 6: asistencia, faltas, cancelaciones y reprogramaciones. El estudio sale de
// la sesión (currentStaff); la base vuelve a validar permisos y decide la seña.
// ---------------------------------------------------------------------------

const stepSchema = z.enum(["checked_in", "started", "finished"]);

function refresh(id: string) {
  revalidatePath("/admin/agenda");
  revalidatePath("/admin/turnos");
  revalidatePath(`/admin/turnos/${id}`);
}

/**
 * Elegir quién atiende un turno sin profesional (agenda, caja al cobrar, o la profesional a sí misma).
 * La base controla que haga el servicio, que no tenga bloqueo y que tenga un lugar libre a esa hora.
 */
export async function assignAppointmentAction(_prev: TurnoState, formData: FormData): Promise<TurnoState> {
  const ctx = await currentStaff();
  const id = uuid.safeParse(formData.get("id"));
  const pro = uuid.safeParse(formData.get("professional"));
  if (!ctx || !id.success) return { error: "No encontramos el turno." };
  if (!pro.success) return { error: "Elegí quién la atiende." };
  if (!can(ctx, "agenda.manage") && !can(ctx, "cash.manage") && !can(ctx, "agenda.mark_own")) {
    return { error: "No tenés permiso para asignar turnos." };
  }
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("assign_appointment", { p_appointment: id.data, p_professional: pro.data });
  if (error) return { error: userFacingDbError(error) };
  refresh(id.data);
  revalidatePath(`/admin/caja/cobrar/${id.data}`);
  // Vuelve a la pantalla de donde vino (detalle del turno o caja), ya con la profesional asignada.
  redirect(safeNext(formData.get("next"), `/admin/turnos/${id.data}`));
}

/** Llegó / empezó / terminó (agenda.manage, o la profesional en sus turnos). */
export async function markAttendanceAction(_prev: TurnoState, formData: FormData): Promise<TurnoState> {
  const ctx = await currentStaff();
  const id = uuid.safeParse(formData.get("id"));
  const step = stepSchema.safeParse(formData.get("step"));
  if (!ctx || !id.success || !step.success) return { error: "No se pudo marcar el turno." };
  if (!can(ctx, "agenda.manage") && !can(ctx, "agenda.mark_own")) return { error: "No tenés permiso para marcar turnos." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("mark_attendance", { p_appointment: id.data, p_step: step.data });
  if (error) return { error: userFacingDbError(error) };
  refresh(id.data);
  return undefined;
}

/** Faltó (solo agenda.manage): la seña se pierde según la política aceptada. */
export async function markNoShowAction(_prev: TurnoState, formData: FormData): Promise<TurnoState> {
  const ctx = await currentStaff();
  const id = uuid.safeParse(formData.get("id"));
  if (!ctx || !id.success) return { error: "No se pudo marcar la falta." };
  if (!can(ctx, "agenda.manage")) return { error: "No tenés permiso para marcar faltas." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("mark_no_show", { p_appointment: id.data });
  if (error) return { error: userFacingDbError(error) };
  refresh(id.data);
  return undefined;
}

export async function correctNoShowAction(_prev: TurnoState, formData: FormData): Promise<TurnoState> {
  const ctx = await currentStaff();
  const id = uuid.safeParse(formData.get("id"));
  const reason = z.string().trim().min(3, "Escribí el motivo (al menos 3 letras).").max(200).safeParse(formData.get("reason"));
  if (!ctx || !id.success) return { error: "No se pudo corregir." };
  if (!can(ctx, "agenda.manage")) return { error: "No tenés permiso para corregir faltas." };
  if (!reason.success) return { error: reason.error.issues[0]?.message ?? "Escribí el motivo." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("correct_no_show", { p_appointment: id.data, p_reason: reason.data });
  if (error) return { error: userFacingDbError(error) };
  refresh(id.data);
  return undefined;
}

const cancelSchema = z.object({
  id: z.uuid(),
  by: z.enum(["client", "studio"], { message: "Elegí quién cancela." }),
  reason: z.string().trim().max(200, "El motivo puede tener hasta 200 caracteres."),
  refund_mode: z.enum(["credit", "refund"]).optional(),
  refund_method: z.enum(["transfer", "cash"]).optional(),
  expected: z.enum(["credited", "forfeited", "refunded", "none"]),
});

/**
 * Cancelar un turno confirmado. Si cancela la clienta (avisó por WhatsApp) aplica la
 * regla de 24 h; si cancela el estudio, nunca pierde (saldo o devolución). La pantalla
 * manda la consecuencia que mostró; si cambió, la base no hace nada.
 */
export async function cancelBookingAction(_prev: TurnoState, formData: FormData): Promise<TurnoState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "agenda.manage")) return { error: "No tenés permiso para cancelar turnos." };
  const by = formData.get("by");
  const noDeposit = formData.get("expected_client") === "none";
  const parsed = cancelSchema.safeParse({
    id: formData.get("id"),
    by,
    reason: formData.get("reason") ?? "",
    refund_mode: by === "studio" && !noDeposit ? formData.get("refund_mode") ?? undefined : undefined,
    refund_method: (!noDeposit && formData.get("refund_method")) || undefined,
    // Sin seña la consecuencia es siempre «none» (la base lo vuelve a decidir).
    expected: noDeposit ? "none"
      : by === "studio" ? (formData.get("refund_mode") === "refund" ? "refunded" : "credited") : formData.get("expected_client"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Revisá los datos." };
  const p = parsed.data;
  if (p.by === "studio" && p.reason.length < 3) return { error: "Escribí el motivo: la clienta lo va a ver." };
  if (p.refund_mode === "refund" && !can(ctx, "cash.manage")) return { error: "Para devolver el dinero hace falta permiso de caja." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("cancel_booking", {
    p_appointment: p.id, p_by: p.by, p_reason: p.reason || null, p_refund_mode: p.refund_mode ?? null,
    p_refund_method: p.refund_method ?? null, p_expected: p.expected,
  });
  if (error) return { error: userFacingDbError(error) };
  refresh(p.id);
  redirect(`/admin/turnos/${p.id}`);
}

const rescheduleSchema = z.object({
  id: z.uuid(),
  // "" = sin asignar (turno sin profesional, 20261201000700): sigue sin profesional.
  professional: z.union([z.uuid({ message: "Elegí la profesional." }), z.literal("")]).transform((v) => v || null),
  expected: z.enum(["transferred", "forfeited", "none"]),
  payment: z.enum(["pending", "transfer", "cash"]),
  by: z.enum(["client", "studio"], { message: "Elegí quién pide el cambio." }),
});

/** Reprogramar desde el panel (sin límite de veces, reglas del turno manual). */
export async function rescheduleBookingAction(_prev: TurnoState, formData: FormData): Promise<TurnoState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "agenda.manage")) return { error: "No tenés permiso para reprogramar turnos." };
  const parsed = rescheduleSchema.safeParse({
    id: formData.get("id"),
    professional: formData.get("professional"),
    expected: formData.get("expected"),
    payment: formData.get("payment") ?? "pending",
    by: formData.get("by"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Revisá los datos." };
  const p = parsed.data;
  const startsAt = localToInstant(String(formData.get("date") ?? ""), String(formData.get("time") ?? ""), ctx.studio.timezone);
  if (!startsAt) return { error: "Elegí el día y la hora." };
  if (p.payment !== "pending" && !can(ctx, "cash.manage")) return { error: "No tenés permiso para registrar cobros." };
  const supabase = await serverSupabase();
  // Recargo del horario nuevo a pagar en el estudio (si el estudio lo cobra): primero se muestra y se
  // confirma; la base lo recalcula y, si cambió, no reprograma. Sin la migración, no hay (null).
  const { data: surData, error: surError } = await supabase.rpc("get_reschedule_surcharge", { p_appointment: p.id, p_starts_at: startsAt });
  const sur = surError ? null : ((surData ?? []) as { due_minor: number; label: string | null; currency: string }[])[0] ?? null;
  const due = sur ? Number(sur.due_minor) : null;
  if (sur && due && formData.get("expected_surcharge") !== String(due)) {
    return { surcharge: { due, text: `Este turno tiene un recargo de ${formatMoney(due, sur.currency)}${sur.label ? ` (${sur.label})` : ""} que se abona en el estudio.` } };
  }
  const args = {
    p_appointment: p.id, p_professional: p.professional, p_starts_at: startsAt,
    p_force_outside_hours: formData.get("force") === "on",
    p_paid_offline_method: p.expected === "forfeited" && p.payment !== "pending" ? p.payment : null,
    p_expected: p.expected,
  };
  // Quién pide el cambio (20261202000100). Con la base anterior la función no lo recibe: lo pide la
  // clienta funciona como siempre; «lo pide el estudio» no se puede aplicar todavía.
  let { data, error } = await supabase.rpc("reschedule_booking", { ...args, p_expected_surcharge: due, p_by: p.by });
  if (error?.code === "PGRST202") {
    if (p.by === "studio") return { error: "«Lo pide el estudio» todavía no está disponible. Mientras tanto, cancelá como estudio y cargá el turno nuevo." };
    ({ data, error } = await supabase.rpc("reschedule_booking", due === null ? args : { ...args, p_expected_surcharge: due }));
  }
  if (error) return { error: userFacingDbError(error) };
  const newId = (data as { appointment_id: string }[])[0]?.appointment_id;
  refresh(p.id);
  redirect(`/admin/turnos/${newId ?? p.id}`);
}

/** Vista previa de «Cambiar servicio» (20261202000300): lo que haría la base ahora, sin hacer nada. */
export type ChangePreview = {
  price_minor: number;
  base_price_minor: number;
  surcharge_percent: number;
  surcharge_minor: number;
  surcharge_label: string | null;
  price_is_from: boolean;
  currency: string;
  requires_deposit: boolean;
  deposit_minor: number;
  credit_applied_minor: number;
  status: "confirmed" | "pending_payment";
  loyalty_reward: string | null;
  professional_name: string;
  duration_minutes: number;
};

export async function previewChangeServiceAction(id: string, service: string): Promise<{ preview?: ChangePreview; error?: string }> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "agenda.manage")) return { error: "No tenés permiso para cambiar turnos." };
  if (!uuid.safeParse(id).success || !uuid.safeParse(service).success) return { error: "Elegí el servicio nuevo." };
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("preview_change_service", { p_appointment: id, p_service: service });
  if (error) {
    if (error.code === "PGRST202") return { error: "Cambiar el servicio todavía no está disponible." };
    return { error: userFacingDbError(error) };
  }
  const row = ((data ?? []) as ChangePreview[])[0];
  return row ? { preview: row } : { error: "No se pudo armar la vista previa." };
}

/**
 * Cambiar el servicio de un turno (agenda.manage): la base cancela como estudio (la seña queda como saldo a
 * favor) y crea el turno nuevo en el mismo horario usando ese saldo para la seña. Todo o nada. Recibe el
 * total que vio la dueña: si cambió, no hace nada.
 */
export async function changeServiceAction(_prev: TurnoState, formData: FormData): Promise<TurnoState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "agenda.manage")) return { error: "No tenés permiso para cambiar turnos." };
  const id = uuid.safeParse(formData.get("id"));
  const service = uuid.safeParse(formData.get("service"));
  const rawTotal = String(formData.get("expected_total") ?? "");
  const total = z.coerce.number().int().min(0).safeParse(rawTotal);
  if (!id.success) return { error: "No encontramos el turno." };
  if (!service.success) return { error: "Elegí el servicio nuevo." };
  if (rawTotal === "" || !total.success) return { error: "Revisá el total antes de cambiar el servicio." };
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("change_appointment_service", {
    p_appointment: id.data, p_service: service.data, p_expected_total: total.data,
  });
  if (error) {
    if (error.code === "PGRST202") return { error: "Cambiar el servicio todavía no está disponible." };
    return { error: userFacingDbError(error) };
  }
  const newId = (data as { appointment_id: string }[])[0]?.appointment_id;
  refresh(id.data);
  redirect(`/admin/turnos/${newId ?? id.data}`);
}
