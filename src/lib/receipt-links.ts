import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

/**
 * Links firmados de los comprobantes (Sprint 10 · §6, D12): duran 60 segundos (alcanza para
 * abrirlo y no queda vivo si alguien lo copia), los PDF se DESCARGAN en vez de abrirse en el
 * navegador (S9: un PDF puede traer links de phishing) y la redirección no deja pasar el link a
 * otro sitio (Referrer-Policy: no-referrer). Storage vuelve a validar la política con la sesión.
 */
export const RECEIPT_LINK_SECONDS = 60;

export async function receiptRedirect(
  supabase: SupabaseClient, bucket: "receipts" | "transfer-receipts", path: string, mime: string | null | undefined,
): Promise<NextResponse> {
  const isPdf = mime === "application/pdf" || path.toLowerCase().endsWith(".pdf");
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, RECEIPT_LINK_SECONDS,
    isPdf ? { download: "comprobante.pdf" } : undefined);
  if (error || !data?.signedUrl) return new NextResponse("No encontrado", { status: 404 });
  return NextResponse.redirect(data.signedUrl, { headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
