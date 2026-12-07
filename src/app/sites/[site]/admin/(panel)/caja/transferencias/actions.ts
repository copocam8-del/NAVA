"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormState } from "@/components/form/form";
import { can, currentStaff } from "@/lib/auth";
import { userFacingDbError } from "@/lib/db-errors";
import { serverSupabase } from "@/lib/supabase/server";
import { rejectSchema, resubmitSchema } from "@/lib/transfer";

/**
 * Decisiones sobre una transferencia (T7, T10, T11, T16). Cada acción vuelve a mirar el
 * permiso; la base revalida estado, monto y permiso con la sesión de la persona.
 */

const uuid = z.uuid();

function refresh() {
  revalidatePath("/admin/caja/transferencias");
  revalidatePath("/admin");
  revalidatePath("/admin/caja");
  revalidatePath("/admin/agenda");
  revalidatePath("/admin/pedidos");
}

/** "Ya vi la plata en mi cuenta: confirmar". Manda el monto que mostró la pantalla. */
export async function confirmTransferAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "payments.verify")) return { error: "Solo el dueño o el encargado confirman transferencias." };
  const id = uuid.safeParse(fd.get("id"));
  const amount = z.coerce.number().int().positive().safeParse(fd.get("expected_amount"));
  if (!id.success || !amount.success) return { error: "No encontramos esa transferencia." };
  if (fd.get("seen") !== "on") return { error: "Marcá que viste la plata acreditada en tu cuenta." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("confirm_transfer", { p_tenant: ctx.tenantId, p_transfer: id.data, p_expected_amount: amount.data });
  if (error) return { error: userFacingDbError(error) };
  refresh();
  redirect("/admin/caja/transferencias?ok=confirmada");
}

/** "Pedir otro comprobante": el cliente ve el motivo y vuelve a tener el tiempo para pagar. */
export async function requestReceiptAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "payments.verify")) return { error: "Solo el dueño o el encargado piden otro comprobante." };
  const id = uuid.safeParse(fd.get("id"));
  const parsed = resubmitSchema.safeParse({ reason: String(fd.get("reason") ?? "") });
  if (!id.success) return { error: "No encontramos esa transferencia." };
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Escribí el motivo." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("request_transfer_receipt", { p_tenant: ctx.tenantId, p_transfer: id.data, p_reason: parsed.data.reason });
  if (error) return { error: userFacingDbError(error) };
  refresh();
  redirect("/admin/caja/transferencias?ok=pedido");
}

/** "Rechazar": cancela la reserva o el pedido (libera horario o stock). */
export async function rejectTransferAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "payments.verify")) return { error: "Solo el dueño o el encargado rechazan transferencias." };
  const id = uuid.safeParse(fd.get("id"));
  const parsed = rejectSchema.safeParse({ reason: fd.get("reason"), note: String(fd.get("note") ?? "") });
  if (!id.success) return { error: "No encontramos esa transferencia." };
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Elegí el motivo." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("reject_transfer", {
    p_tenant: ctx.tenantId, p_transfer: id.data, p_reason: parsed.data.reason, p_note: parsed.data.note,
  });
  if (error) return { error: userFacingDbError(error) };
  refresh();
  redirect("/admin/caja/transferencias?ok=rechazada");
}

/** "Ya devolví": la barbería transfirió la devolución desde su banco. */
export async function refundDoneAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "cash.manage")) return { error: "No tenés permiso para registrar devoluciones." };
  const id = uuid.safeParse(fd.get("id"));
  if (!id.success) return { error: "No encontramos esa transferencia." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("mark_transfer_refund_done", { p_tenant: ctx.tenantId, p_transfer: id.data });
  if (error) return { error: userFacingDbError(error) };
  refresh();
  redirect("/admin/caja/transferencias?ok=devuelta");
}
