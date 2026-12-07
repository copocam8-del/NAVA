"use server";

import { revalidatePath } from "next/cache";
import { can, currentStaff } from "@/lib/auth";
import { firstIssue } from "@/lib/catalog-schemas";
import { userFacingDbError } from "@/lib/db-errors";
import { paymentsConfig } from "@/lib/payments/config";
import { processRefund } from "@/lib/payments/flows";
import { orderAdvanceSchema, orderCancelSchema } from "@/lib/shop-schemas";
import { serverSupabase } from "@/lib/supabase/server";

/**
 * Pedidos en el panel (shop.orders). Cada acción vuelve a verificar con
 * currentStaff() + can(); la base decide las transiciones (advance_order, cancel_order).
 */
export type OrderFormState = { error?: string; ok?: string } | undefined;

const STEP_OK: Record<string, string> = {
  preparing: "Pedido en preparación.", ready_for_pickup: "Pedido listo para retirar.", shipped: "Pedido enviado.", delivered: "Pedido entregado.",
};

export async function advanceOrderAction(_prev: OrderFormState, formData: FormData): Promise<OrderFormState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "shop.orders")) return { error: "No tenés permiso para mover pedidos." };
  const parsed = orderAdvanceSchema.safeParse({
    id: formData.get("id"), to: formData.get("to"), carrier: formData.get("carrier"), tracking: formData.get("tracking"),
  });
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("advance_order", {
    p_order: parsed.data.id, p_to: parsed.data.to, p_carrier: parsed.data.carrier ?? null, p_tracking: parsed.data.tracking ?? null,
  });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/admin", "layout");
  return { ok: STEP_OK[parsed.data.to] };
}

/**
 * Cancelar un pedido pagado (T15): la base devuelve las unidades y pide la devolución
 * del 100%; el servidor se la pide a Mercado Pago en el momento (si falla, la revisión
 * periódica la reintenta).
 */
export async function cancelOrderAction(_prev: OrderFormState, formData: FormData): Promise<OrderFormState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "shop.orders")) return { error: "No tenés permiso para cancelar pedidos." };
  if (!can(ctx, "cash.manage")) return { error: "Cancelar un pedido pagado devuelve el dinero: necesitás permiso de caja." };
  const parsed = orderCancelSchema.safeParse({ id: formData.get("id"), reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  if (formData.get("confirm") !== "on") return { error: "Confirmá que querés cancelar el pedido y devolver el dinero." };
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("cancel_order", { p_order: parsed.data.id, p_reason: parsed.data.reason });
  if (error) return { error: userFacingDbError(error) };
  const row = (data as Array<{ refund_id: string; account_id: string; provider_payment_id: string }>)[0];
  if (row && paymentsConfig()) await processRefund(row.refund_id, row.account_id, row.provider_payment_id);
  revalidatePath("/admin", "layout");
  return { ok: row ? "Cancelamos el pedido, devolvimos las unidades al stock y pedimos la devolución del dinero." : "Cancelamos el pedido y devolvimos las unidades al stock." };
}
