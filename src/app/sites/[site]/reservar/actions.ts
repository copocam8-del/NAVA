"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { LEGAL_VERSION } from "@/lib/legal";
import { simulatedPaymentsEnabled } from "@/lib/app-env";
import { z } from "zod";
import { parseInstant, parseProChoice } from "@/lib/booking-format";
import { userFacingDbError } from "@/lib/db-errors";
import { paymentsConfig } from "@/lib/payments/config";
import { createDepositCheckout } from "@/lib/payments/flows";
import { currentOrigin, currentStudio } from "@/lib/request";
import { serverSupabase } from "@/lib/supabase/server";
import { phoneSchema } from "@/lib/validation";

export type BookingState = { error?: string } | undefined;

const codeSchema = z.string().regex(/^[2-9A-HJKMNP-Z]{6}$/i);

/**
 * Crea la reserva (esperando pago). La base recalcula TODO: disponibilidad, quién
 * atiende, precio, seña, vencimiento y política; acá solo se valida la forma.
 */
export async function createBookingAction(_prev: BookingState, formData: FormData): Promise<BookingState> {
  const studio = await currentStudio();
  if (!studio) return { error: "Esta barbería no está disponible." };

  const service = z.uuid().safeParse(formData.get("service"));
  const pro = parseProChoice(formData.get("pro"));
  const startsAt = parseInstant(formData.get("starts_at"));
  const policy = z.coerce.number().int().positive().safeParse(formData.get("policy_version"));
  if (!service.success || !pro || !startsAt || !policy.success) return { error: "La reserva no es válida. Volvé a elegir el horario." };
  if (formData.get("accept_policy") !== "on") return { error: "Para reservar tenés que aceptar la política de la barbería." };
  const phone = phoneSchema.safeParse(formData.get("phone"));
  if (!phone.success) return { error: "Ingresá un teléfono válido para que la barbería pueda avisarte." };
  const note = String(formData.get("note") ?? "").trim();
  if (note.length > 300) return { error: "La nota puede tener hasta 300 caracteres." };

  const expected = z.coerce.number().int().min(0).safeParse(formData.get("expected_total"));
  if (!expected.success) return { error: "La reserva no es válida. Volvé a elegir el horario." };

  const supabase = await serverSupabase();
  const args = {
    p_slug: studio.slug,
    p_service: service.data,
    p_professional: pro === "any" ? null : pro,
    p_starts_at: startsAt.toISOString(),
    p_accepted_policy_version: policy.data,
    p_phone: phone.data,
    p_client_note: note || null,
  };
  // La base recibe el total que vio el cliente (con el recargo) y no reserva si cambió. Con la base
  // anterior a los recargos esa función no existe todavía (PGRST202): se reserva como antes.
  let { data, error } = await supabase.rpc("create_online_booking_checked", { ...args, p_expected_total: expected.data });
  if (error?.code === "PGRST202") ({ data, error } = await supabase.rpc("create_online_booking", args));
  if (error) {
    // Cambió el precio: el resumen se vuelve a armar con el precio nuevo, junto al aviso.
    if (error.message.startsWith("Cambió el precio")) revalidatePath("/reservar/confirmar");
    return { error: userFacingDbError(error) };
  }
  const code = (data as { code: string }[])[0]?.code;
  if (!code) return { error: "No pudimos crear la reserva. Probá de nuevo." };
  // Sprint 10 · §9: la casilla incluye los términos y la privacidad (queda registrado por cuenta).
  const { error: legalError } = await supabase.rpc("accept_legal", { p_version: LEGAL_VERSION });
  if (legalError) console.error("accept_legal", legalError.code);
  redirect(`/reserva/${code}`);
}

export async function releaseBookingAction(formData: FormData): Promise<void> {
  const studio = await currentStudio();
  const code = codeSchema.safeParse(formData.get("code"));
  if (!studio || !code.success) return;
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("release_my_pending_booking", { p_slug: studio.slug, p_code: code.data });
  if (error) console.error("release_my_pending_booking", userFacingDbError(error));
  redirect(`/reserva/${code.data.toUpperCase()}`);
}

export type PayState = { error?: string } | undefined;

/**
 * "Pagar seña con Mercado Pago": crea (o reutiliza) el link de Checkout Pro en la
 * cuenta de la barbería y manda al cliente a pagar. El monto lo pone la base. Volver
 * de Mercado Pago NO confirma nada: lo confirma el aviso verificado contra su API.
 */
export async function payDepositAction(_prev: PayState, formData: FormData): Promise<PayState> {
  const studio = await currentStudio();
  const code = codeSchema.safeParse(formData.get("code"));
  if (!studio || !code.success) return { error: "No encontramos tu reserva." };
  if (!paymentsConfig()) return { error: "El pago online no está disponible en este momento. Escribile a la barbería." };
  const result = await createDepositCheckout(studio.slug, code.data, await currentOrigin());
  if ("error" in result) return { error: result.error };
  redirect(result.url);
}

/**
 * SOLO DESARROLLO: simula el aviso de pago aprobado de Mercado Pago. Doble llave:
 * la variable de entorno tiene que estar prendida Y la función tiene que existir en la
 * base (solo la crea el seed de desarrollo; en producción no existe).
 */
export async function simulatePaymentAction(formData: FormData): Promise<void> {
  if (!simulatedPaymentsEnabled()) return; // nunca en producción (Sprint 10 · §7)
  const studio = await currentStudio();
  const code = codeSchema.safeParse(formData.get("code"));
  if (!studio || !code.success) return;
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("dev_simulate_deposit_payment", { p_slug: studio.slug, p_code: code.data });
  if (error) console.error("dev_simulate_deposit_payment", error.message);
  redirect(`/reserva/${code.data.toUpperCase()}`);
}

export type TermsState = { error?: string } | undefined;

const cancelExpectedSchema = z.enum(["credited", "forfeited", "none"]);
const rescheduleExpectedSchema = z.enum(["transferred", "forfeited", "none"]);

/**
 * El cliente cancela un turno confirmado. Manda la consecuencia que VIO; la base la
 * recalcula (regla de 24 h en la hora de la barbería) y, si cambió, no hace nada.
 */
export async function cancelMyBookingAction(_prev: TermsState, formData: FormData): Promise<TermsState> {
  const studio = await currentStudio();
  const code = codeSchema.safeParse(formData.get("code"));
  const expected = cancelExpectedSchema.safeParse(formData.get("expected"));
  if (!studio || !code.success || !expected.success) return { error: "No encontramos tu reserva." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("cancel_my_booking", {
    p_slug: studio.slug, p_code: code.data, p_expected: expected.data,
  });
  if (error) return { error: userFacingDbError(error) };
  redirect(`/reserva/${code.data.toUpperCase()}`);
}

/** El cliente cambia el día u horario (mismo servicio). La base decide la seña. */
export async function rescheduleMyBookingAction(_prev: TermsState, formData: FormData): Promise<TermsState> {
  const studio = await currentStudio();
  const code = codeSchema.safeParse(formData.get("code"));
  const pro = z.uuid().safeParse(formData.get("pro"));
  const startsAt = parseInstant(formData.get("starts_at"));
  const expected = rescheduleExpectedSchema.safeParse(formData.get("expected"));
  if (!studio || !code.success || !pro.success || !startsAt || !expected.success) {
    return { error: "El cambio no es válido. Volvé a elegir el horario." };
  }
  // El recargo que se le mostró (a pagar en la barbería): la base lo recalcula y, si cambió, no cambia nada.
  const shown = formData.get("expected_surcharge");
  const surcharge = shown === null ? null : z.coerce.number().int().min(0).safeParse(shown);
  if (surcharge && !surcharge.success) return { error: "El cambio no es válido. Volvé a elegir el horario." };
  const supabase = await serverSupabase();
  const args = {
    p_slug: studio.slug, p_code: code.data, p_professional: pro.data,
    p_starts_at: startsAt.toISOString(), p_expected: expected.data,
  };
  let { data, error } = await supabase.rpc("reschedule_my_booking", { ...args, ...(surcharge ? { p_expected_surcharge: surcharge.data } : {}) });
  // Con la base anterior a los recargos, la función no recibe el recargo: se cambia como antes.
  if (error?.code === "PGRST202" && surcharge) ({ data, error } = await supabase.rpc("reschedule_my_booking", args));
  if (error) {
    if (error.message.startsWith("Cambió el recargo")) revalidatePath(`/reserva/${code.data.toUpperCase()}/cambiar/confirmar`);
    return { error: userFacingDbError(error) };
  }
  const newCode = (data as { code: string }[])[0]?.code;
  if (!newCode) return { error: "No pudimos cambiar el turno. Probá de nuevo." };
  redirect(`/reserva/${newCode}`);
}
