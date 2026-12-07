"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { can, currentStaff } from "@/lib/auth";
import { userFacingDbError } from "@/lib/db-errors";
import { paymentsConfig } from "@/lib/payments/config";
import { processRefund } from "@/lib/payments/flows";
import { encryptSecret, pkceChallenge, randomToken, sha256Hex, verifierAad } from "@/lib/payments/crypto";
import { authorizationUrl } from "@/lib/payments/mp-api";
import { serverSupabase } from "@/lib/supabase/server";
import { transferAccountSchema } from "@/lib/transfer";
import { z } from "zod";

export type PaymentsActionState = { error?: string; ok?: string } | undefined;

/**
 * "Conectar Mercado Pago" (solo payments.manage, P5). Crea el state (se guarda solo
 * su hash, atado a esta usuaria y esta barbería, 10 minutos) y el verificador PKCE
 * cifrado, y manda al dueño a autorizar en Mercado Pago.
 *
 * El state empieza con el slug de la barbería: Mercado Pago vuelve a UNA sola URL
 * (dominio raíz) y así sabemos a qué subdominio reenviar. No es un dato sensible.
 */
export async function connectMpAction(): Promise<PaymentsActionState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "payments.manage")) return { error: "Solo el dueño puede conectar Mercado Pago." };
  const cfg = paymentsConfig();
  if (!cfg) return { error: "Mercado Pago todavía no está disponible. Avisanos y lo activamos." };

  const state = `${ctx.studio.slug}.${randomToken(32)}`;
  const stateHash = sha256Hex(state);
  const verifier = randomToken(48);
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("begin_mp_connection", {
    p_tenant: ctx.tenantId,
    p_state_hash: stateHash,
    p_code_verifier_enc: encryptSecret(verifier, verifierAad(ctx.tenantId, stateHash), cfg.keys),
  });
  if (error) return { error: userFacingDbError(error) };
  redirect(authorizationUrl(cfg.mp, state, pkceChallenge(verifier)));
}

/** "Desconectar" (P6): borra los tokens y apaga las reservas online. */
export async function disconnectMpAction(): Promise<PaymentsActionState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "payments.manage")) return { error: "Solo el dueño puede desconectar Mercado Pago." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("disconnect_mp", { p_tenant: ctx.tenantId });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/", "layout");
  return { ok: "Desconectamos Mercado Pago y apagamos las reservas online." };
}

/**
 * "Reintentar devolución" (cash.manage). retry_refund valida permiso y estado con la
 * sesión de la persona; recién después el servidor le pide la devolución a Mercado Pago.
 */
export async function retryRefundAction(formData: FormData): Promise<void> {
  const ctx = await currentStaff();
  const id = z.uuid().safeParse(formData.get("payment_id"));
  if (!ctx || !can(ctx, "cash.manage") || !id.success || !paymentsConfig()) return;
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("retry_refund", { p_payment: id.data });
  if (error) {
    console.error("retry_refund", userFacingDbError(error));
    return;
  }
  const row = (data as Array<{ refund_id: string; account_id: string; provider_payment_id: string }>)[0];
  if (row) await processRefund(row.refund_id, row.account_id, row.provider_payment_id);
  revalidatePath("/admin/pagos/movimientos");
}

/** "Qué medios ofrecés" (payments.manage, T1). La base pide los datos de la cuenta para transferencia. */
export async function setPaymentMethodsAction(_prev: PaymentsActionState, formData: FormData): Promise<PaymentsActionState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "payments.manage")) return { error: "Solo el dueño puede elegir los medios de pago." };
  const mp = formData.get("mercadopago") === "on";
  const transfer = formData.get("transfer") === "on";
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("set_payment_methods", { p_tenant: ctx.tenantId, p_mercadopago: mp, p_transfer: transfer });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/", "layout");
  if (!mp && !transfer) return { ok: "Guardamos. Sin ningún medio de pago, las reservas online y la tienda quedan apagadas." };
  return { ok: mp && transfer ? "Guardamos: el cliente va a elegir cómo pagar." : `Guardamos: los clientes pagan solo ${mp ? "con Mercado Pago" : "por transferencia"}.` };
}

/** Alias/CBU y titular (payments.manage, T3). Se audita en la base. */
export async function saveTransferAccountAction(_prev: PaymentsActionState, formData: FormData): Promise<PaymentsActionState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "payments.manage")) return { error: "Solo el dueño puede cambiar los datos para transferencias." };
  const parsed = transferAccountSchema.safeParse({
    holder_name: String(formData.get("holder_name") ?? ""), alias: String(formData.get("alias") ?? ""),
    cbu: String(formData.get("cbu") ?? ""), bank_name: String(formData.get("bank_name") ?? ""),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Revisá los datos." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("save_transfer_account", {
    p_tenant: ctx.tenantId, p_holder_name: parsed.data.holder_name, p_alias: parsed.data.alias,
    p_cbu: parsed.data.cbu, p_bank_name: parsed.data.bank_name,
  });
  if (error) return { error: userFacingDbError(error) };
  revalidatePath("/admin/pagos");
  return { ok: "Guardamos los datos. Las reservas que ya estaban esperando conservan los datos que vio cada cliente." };
}
