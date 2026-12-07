import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getStudio } from "@/lib/studio";
import { receiptRedirect } from "@/lib/receipt-links";
import { serverSupabase } from "@/lib/supabase/server";

/**
 * Comprobante de transferencia de la clienta: solo el suyo (lo busca en su pago con
 * my_transfer) y con una URL firmada de 60 segundos (Storage vuelve a validar la política). Los PDF
 * se descargan (Sprint 10 · §6).
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ site: string; id: string }> }) {
  const { site, id } = await params;
  const kind = req.nextUrl.searchParams.get("tipo");
  const code = req.nextUrl.searchParams.get("codigo") ?? "";
  const studio = await getStudio(site);
  const notFound = () => new NextResponse("No encontrado", { status: 404 });
  if (!studio || !z.uuid().safeParse(id).success || (kind !== "booking" && kind !== "order") || !/^[2-9A-HJKMNP-Z]{6}$/i.test(code)) {
    return notFound();
  }
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("my_transfer", { p_slug: studio.slug, p_kind: kind, p_code: code });
  if (error || !data) return notFound();
  const r = (data as { receipts: { id: string; path: string; mime: string }[] }).receipts.find((x) => x.id === id);
  if (!r?.path) return notFound();
  return receiptRedirect(supabase, "transfer-receipts", r.path, r.mime);
}
