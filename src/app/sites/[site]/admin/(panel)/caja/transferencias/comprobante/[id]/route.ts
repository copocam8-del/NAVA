import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { can, currentStaff } from "@/lib/auth";
import { receiptRedirect } from "@/lib/receipt-links";
import { serverSupabase } from "@/lib/supabase/server";

/**
 * Comprobante de una transferencia (T8): bucket privado. Con cash.read o payments.verify,
 * redirige a una URL firmada de 60 segundos (Storage vuelve a validar con la sesión). Los PDF se
 * descargan (Sprint 10 · §6).
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await currentStaff();
  if (!ctx || !(can(ctx, "cash.read") || can(ctx, "payments.verify")) || !z.uuid().safeParse(id).success) {
    return new NextResponse("No encontrado", { status: 404 });
  }
  const supabase = await serverSupabase();
  const { data } = await supabase.from("transfer_receipts").select("path, mime").eq("tenant_id", ctx.tenantId).eq("id", id).maybeSingle();
  const row = data as { path: string; mime: string } | null;
  if (!row?.path) return new NextResponse("No encontrado", { status: 404 });
  return receiptRedirect(supabase, "transfer-receipts", row.path, row.mime);
}
