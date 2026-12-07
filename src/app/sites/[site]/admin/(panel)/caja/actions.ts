"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormState } from "@/components/form/form";
import { can, currentStaff } from "@/lib/auth";
import { uploadBlocked } from "@/lib/auth-throttle";
import { detectImageType } from "@/lib/brand";
import { IMAGE_ERRORS, IMAGE_INPUT_MAX_BYTES, processImage } from "@/lib/image";
import { reportError } from "@/lib/monitoring";
import { receiptMessage, signReceipt, SIGNING_MISSING } from "@/lib/receipt-signature";
import { isStudioMethod } from "@/lib/cash-labels";
import { parseCharge, parseClose, parseMovement, reasonSchema } from "@/lib/cash-schemas";
import { userFacingDbError } from "@/lib/db-errors";
import { parseMoneyToMinor } from "@/lib/money";
import { serverSupabase } from "@/lib/supabase/server";
import { safeNext } from "@/lib/validation";

/**
 * Acciones de la caja (Sprint 8). La barbería sale de la sesión (currentStaff), nunca del
 * formulario; cada acción verifica el permiso y la base vuelve a validar y decide.
 */

const uuid = z.uuid();
const RECEIPT_MAX = 2 * 1024 * 1024;

function refreshCash(extra: string[] = []) {
  for (const p of ["/admin/caja", "/admin/caja/movimientos", "/admin/agenda", "/admin", ...extra]) revalidatePath(p);
}

/** Abrir la caja (cash.manage). Fondo inicial: lo que quedó en el último cierre, corregible. */
export async function openCashAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "cash.manage")) return { error: "No tenés permiso para abrir la caja." };
  const raw = String(fd.get("opening") ?? "").trim();
  const parsed = raw === "" || raw === "0" ? { ok: true as const, minor: 0 } : parseMoneyToMinor(raw);
  if (!parsed.ok) return { error: "Escribí el efectivo como 12.500 o 12.500,50." };
  const note = String(fd.get("note") ?? "").trim().slice(0, 200);
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("open_cash_session", { p_tenant: ctx.tenantId, p_opening_cash: parsed.minor, p_note: note || null });
  if (error) return { error: userFacingDbError(error) };
  refreshCash();
  redirect(safeNext(fd.get("next"), "/admin/caja"));
}

/** Cobrar un turno (cash.manage; el descuento además cash.discount, lo vuelve a exigir la base). */
export async function chargeAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "cash.manage")) return { error: "No tenés permiso para cobrar." };
  const id = uuid.safeParse(fd.get("id"));
  if (!id.success) return { error: "No encontramos ese turno." };
  const parsed = parseCharge(Object.fromEntries(fd));
  if (!parsed.ok) return { error: parsed.error };
  if (parsed.data.adjustments.some((a) => a.kind === "discount") && !can(ctx, "cash.discount")) {
    return { error: "Solo el dueño o el encargado pueden hacer descuentos." };
  }
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("charge_appointment", {
    p_tenant: ctx.tenantId, p_appointment: id.data, p_lines: parsed.data.lines,
    p_adjustments: parsed.data.adjustments, p_expected_due: parsed.data.expectedDue,
  });
  if (error) return { error: userFacingDbError(error) };
  refreshCash([`/admin/turnos/${id.data}`]);
  redirect(`${safeNext(fd.get("next"), `/admin/turnos/${id.data}`)}${String(fd.get("next") ?? "").includes("?") ? "&" : "?"}cobrado=1`);
}

/** Marcar la seña cobrada en la barbería (cash.manage): todos los medios de la barbería, con la caja abierta. */
export async function markDepositPaidAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "cash.manage")) return { error: "No tenés permiso para registrar cobros." };
  const id = uuid.safeParse(fd.get("id"));
  const method = fd.get("method");
  if (!id.success || !isStudioMethod(method)) return { error: "Elegí el medio de pago." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("mark_deposit_paid_offline", { p_appointment: id.data, p_method: method });
  if (error) return { error: userFacingDbError(error) };
  refreshCash([`/admin/turnos/${id.data}`, "/admin/turnos"]);
  return { ok: "Listo: la seña quedó cobrada y el turno, confirmado." };
}

/**
 * Sube un comprobante a la carpeta privada de la barbería: una foto (hasta 10 MB, se comprime a WebP
 * y pierde los metadatos, Sprint 10 · §12) o un PDF de hasta 2 MB (tal cual).
 */
async function uploadReceipt(tenantId: string, userId: string, file: FormDataEntryValue | null): Promise<{ path: string; mime: string; size: number; signature: string } | { error: string } | null> {
  if (!(file instanceof File) || file.size === 0) return null;
  if (file.size > IMAGE_INPUT_MAX_BYTES) return { error: IMAGE_ERRORS.tooBig };
  const raw = new Uint8Array(await file.arrayBuffer());
  const img = detectImageType(raw);
  const isPdf = raw.length > 4 && String.fromCharCode(...raw.slice(0, 5)) === "%PDF-";
  if (!img && !isPdf) return { error: "El comprobante tiene que ser una foto (JPG, PNG o WebP) o un PDF." };
  if (isPdf && raw.length > RECEIPT_MAX) return { error: "El PDF pesa más de 2 MB. Probá con una foto del comprobante." };
  const blocked = await uploadBlocked(userId);
  if (blocked) return { error: blocked };
  let bytes = raw;
  let ext = "pdf";
  let mime = "application/pdf";
  if (img) {
    const out = await processImage(raw, "receipt");
    if ("error" in out) return { error: out.error };
    bytes = out.bytes;
    ext = out.ext;
    mime = out.mime;
  }
  const path = `${tenantId}/receipts/${new Date().getUTCFullYear()}/${crypto.randomUUID()}.${ext}`;
  const supabase = await serverSupabase();
  // Sprint 11 · A3: espacio del plan.
  const { data: fits } = await supabase.rpc("storage_allows", { p_tenant: tenantId, p_bytes: bytes.length });
  if (fits === false) return { error: "Se llenó el espacio de tu plan para fotos y comprobantes. Borrá fotos que no uses o escribile a NAVA para ampliarlo." };
  const { error } = await supabase.storage.from("receipts").upload(path, bytes, { contentType: mime, upsert: false });
  if (error) {
    console.error("upload receipt", error.message);
    return { error: "No pudimos subir el comprobante. Probá de nuevo." };
  }
  // Firma del servidor (S8): la base solo registra comprobantes que pasaron por acá.
  const signature = signReceipt(receiptMessage({ kind: "cash", tenantId, path, mime, size: bytes.length }));
  if (!signature) {
    reportError("Comprobantes: falta RECEIPT_SIGNING_KEY");
    return { error: SIGNING_MISSING };
  }
  return { path, mime, size: bytes.length, signature };
}

/** Gasto, ingreso o retiro (cash.expenses), con comprobante opcional. */
export async function recordMovementAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "cash.expenses")) return { error: "No tenés permiso para registrar gastos ni ingresos." };
  const parsed = parseMovement(Object.fromEntries(fd));
  if (!parsed.ok) return { error: parsed.error };
  const receipt = await uploadReceipt(ctx.tenantId, ctx.user.id, fd.get("receipt"));
  if (receipt && "error" in receipt) return { error: receipt.error };
  const m = parsed.data;
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("record_cash_movement", {
    p_tenant: ctx.tenantId, p_kind: m.kind, p_category: m.category, p_method: m.method, p_amount: m.amount_minor,
    p_description: m.description, p_receipt_date: m.receipt_date,
  });
  if (error) return { error: userFacingDbError(error) };
  if (receipt) {
    const { error: attachError } = await supabase.rpc("attach_cash_receipt", {
      p_tenant: ctx.tenantId, p_movement: data as string, p_path: receipt.path, p_mime: receipt.mime, p_size: receipt.size, p_signature: receipt.signature,
    });
    if (attachError) console.error("attach_cash_receipt", attachError.message);
  }
  refreshCash();
  redirect("/admin/caja?ok=movimiento");
}

/** Agregar un comprobante después (no se cambia ni se quita). */
export async function attachReceiptAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await currentStaff();
  if (!ctx || (!can(ctx, "cash.expenses") && !can(ctx, "cash.manage"))) return { error: "No tenés permiso para agregar comprobantes." };
  const id = uuid.safeParse(fd.get("id"));
  if (!id.success) return { error: "No encontramos ese movimiento." };
  const receipt = await uploadReceipt(ctx.tenantId, ctx.user.id, fd.get("receipt"));
  if (!receipt) return { error: "Elegí la foto o el PDF del comprobante." };
  if ("error" in receipt) return { error: receipt.error };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("attach_cash_receipt", {
    p_tenant: ctx.tenantId, p_movement: id.data, p_path: receipt.path, p_mime: receipt.mime, p_size: receipt.size, p_signature: receipt.signature,
  });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath(`/admin/caja/movimientos/${id.data}`);
  return { ok: "Comprobante agregado." };
}

/** Anular un movimiento (cash.close): otro al revés, con motivo. */
export async function reverseMovementAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "cash.close")) return { error: "No tenés permiso para anular movimientos." };
  const id = uuid.safeParse(fd.get("id"));
  const reason = reasonSchema.safeParse(fd.get("reason"));
  if (!id.success) return { error: "No encontramos ese movimiento." };
  if (!reason.success) return { error: reason.error.issues[0]?.message ?? "Escribí el motivo." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("reverse_cash_movement", { p_tenant: ctx.tenantId, p_movement: id.data, p_reason: reason.data });
  if (error) return { error: userFacingDbError(error) };
  refreshCash([`/admin/caja/movimientos/${id.data}`]);
  return { ok: "Movimiento anulado. La anulación quedó en la caja de hoy." };
}

/** Cerrar la caja (cash.close): lo contado por medio, el retiro y el motivo si hay diferencia. */
export async function closeCashAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "cash.close")) return { error: "No tenés permiso para cerrar la caja." };
  const parsed = parseClose(Object.fromEntries(fd));
  if (!parsed.ok) return { error: parsed.error };
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("close_cash_session", {
    p_tenant: ctx.tenantId, p_counts: parsed.data.counts, p_withdrawn: parsed.data.withdrawn, p_note: parsed.data.note,
  });
  if (error) return { error: userFacingDbError(error) };
  refreshCash(["/admin/caja/cierres"]);
  redirect(`/admin/caja/cierres/${data as string}?ok=1`);
}

/** Ajuste de una caja cerrada (cash.close): entra en la caja de hoy. */
export async function adjustSessionAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "cash.close")) return { error: "No tenés permiso para ajustar la caja." };
  const id = uuid.safeParse(fd.get("id"));
  const method = fd.get("method");
  const reason = reasonSchema.safeParse(fd.get("reason"));
  const amt = parseMoneyToMinor(String(fd.get("amount") ?? ""));
  if (!id.success) return { error: "No encontramos esa caja." };
  if (!isStudioMethod(method)) return { error: "Elegí el medio de pago." };
  if (!amt.ok || amt.minor === 0) return { error: "Escribí el monto como 12.500 o 12.500,50." };
  if (!reason.success) return { error: reason.error.issues[0]?.message ?? "Escribí el motivo." };
  const sign = fd.get("direction") === "out" ? -1 : 1;
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("cash_adjustment", {
    p_tenant: ctx.tenantId, p_session: id.data, p_method: method, p_amount: sign * amt.minor, p_reason: reason.data,
  });
  if (error) return { error: userFacingDbError(error) };
  refreshCash([`/admin/caja/cierres/${id.data}`, "/admin/caja/cierres"]);
  return { ok: "Ajuste registrado en la caja de hoy." };
}

// ---------------------------------------------------------------------------
// Categorías (cash.expenses)
// ---------------------------------------------------------------------------
export async function saveCategoryAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "cash.expenses")) return { error: "No tenés permiso para cambiar las categorías." };
  const id = fd.get("id") ? uuid.safeParse(fd.get("id")) : null;
  if (id && !id.success) return { error: "No encontramos esa categoría." };
  const kind = z.enum(["expense", "withdrawal", "income"]).safeParse(fd.get("kind"));
  const name = z.string().trim().min(2, "El nombre tiene que tener entre 2 y 40 caracteres.").max(40, "El nombre tiene que tener entre 2 y 40 caracteres.").safeParse(fd.get("name"));
  if (!id && !kind.success) return { error: "Elegí el tipo." };
  if (!name.success) return { error: name.error.issues[0]?.message };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("save_cash_category", {
    p_tenant: ctx.tenantId, p_id: id?.data ?? null, p_kind: kind.success ? kind.data : null, p_name: name.data,
  });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/admin/caja/categorias");
  return { ok: id ? "Categoría renombrada." : "Categoría creada." };
}

export async function archiveCategoryAction(fd: FormData): Promise<void> {
  const ctx = await currentStaff();
  const id = uuid.safeParse(fd.get("id"));
  if (!ctx || !can(ctx, "cash.expenses") || !id.success) return;
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("archive_cash_category", { p_tenant: ctx.tenantId, p_id: id.data, p_archived: fd.get("archived") === "1" });
  if (error) console.error("archive_cash_category", userFacingDbError(error));
  revalidatePath("/admin/caja/categorias");
}

export async function moveCategoryAction(fd: FormData): Promise<void> {
  const ctx = await currentStaff();
  const id = uuid.safeParse(fd.get("id"));
  const kind = z.enum(["expense", "withdrawal", "income"]).safeParse(fd.get("kind"));
  if (!ctx || !can(ctx, "cash.expenses") || !id.success || !kind.success) return;
  const supabase = await serverSupabase();
  const { data } = await supabase.from("cash_categories").select("id").eq("tenant_id", ctx.tenantId).eq("kind", kind.data)
    .is("system_key", null).is("archived_at", null).order("position").order("name");
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  const i = ids.indexOf(id.data);
  const j = fd.get("dir") === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  const { error } = await supabase.rpc("reorder_cash_categories", { p_tenant: ctx.tenantId, p_kind: kind.data, p_ids: ids });
  if (error) console.error("reorder_cash_categories", userFacingDbError(error));
  revalidatePath("/admin/caja/categorias");
}
