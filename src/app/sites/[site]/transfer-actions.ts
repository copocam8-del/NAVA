"use server";

import { createHash, randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getUser } from "@/lib/auth";
import { countAttempt, secondsBlocked } from "@/lib/auth-throttle";
import { waitMessage } from "@/lib/auth-throttle-rules";
import { userFacingDbError } from "@/lib/db-errors";
import { currentStudio } from "@/lib/request";
import { serverSupabase } from "@/lib/supabase/server";
import { IMAGE_ERRORS, IMAGE_INPUT_MAX_BYTES, processImage } from "@/lib/image";
import { reportError } from "@/lib/monitoring";
import { receiptMessage, signReceipt, SIGNING_MISSING } from "@/lib/receipt-signature";
import { RECEIPT_EXT, RECEIPT_MAX_BYTES, sniffReceiptMime } from "@/lib/transfer";

export type TransferActionState = { error?: string } | undefined;

const kindSchema = z.enum(["booking", "order"]);
const codeSchema = z.string().regex(/^[2-9A-HJKMNP-Z]{6}$/i).transform((c) => c.toUpperCase());
const back = (kind: "booking" | "order", code: string) => (kind === "booking" ? `/reserva/${code}` : `/compras/${code}`);

/**
 * "Pagar por transferencia": la base crea el pago con el monto exacto y la foto de los
 * datos de la barbería. Elegir transferencia no confirma nada.
 */
export async function startTransferAction(_prev: TransferActionState, fd: FormData): Promise<TransferActionState> {
  const studio = await currentStudio();
  const kind = kindSchema.safeParse(fd.get("kind"));
  const code = codeSchema.safeParse(fd.get("code"));
  if (!studio || !kind.success || !code.success) return { error: "No encontramos tu reserva o pedido." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("start_transfer_payment", { p_slug: studio.slug, p_kind: kind.data, p_code: code.data });
  if (error) return { error: userFacingDbError(error) };
  redirect(back(kind.data, code.data));
}

/**
 * "Ya transferí: subir comprobante". El archivo se revisa por su contenido, se sube con
 * la sesión del cliente a la carpeta privada de su pago (la política del bucket
 * controla que sea suyo) y la base lo registra. Subir un comprobante NO confirma nada:
 * confirma la barbería después de ver la plata en su cuenta.
 */
export async function submitReceiptAction(_prev: TransferActionState, fd: FormData): Promise<TransferActionState> {
  const studio = await currentStudio();
  const user = await getUser();
  const kind = kindSchema.safeParse(fd.get("kind"));
  const code = codeSchema.safeParse(fd.get("code"));
  const transfer = z.uuid().safeParse(fd.get("transfer_id"));
  if (!studio || !user || !kind.success || !code.success || !transfer.success) return { error: "No encontramos tu pago." };

  const wait = await secondsBlocked("receipt", user.id);
  if (wait > 0) return { error: waitMessage(wait) };

  const file = fd.get("receipt");
  if (!(file instanceof File) || file.size === 0) return { error: "Elegí la foto o el PDF del comprobante." };
  if (file.size > IMAGE_INPUT_MAX_BYTES) return { error: IMAGE_ERRORS.tooBig };
  const raw = new Uint8Array(await file.arrayBuffer());
  const sniffed = sniffReceiptMime(raw);
  if (!sniffed) return { error: "El comprobante tiene que ser una foto (JPG, PNG o WEBP) o un PDF." };
  if (sniffed === "application/pdf" && raw.length > RECEIPT_MAX_BYTES) {
    return { error: "El PDF pesa más de 3 MB. Probá con una captura de pantalla del comprobante." };
  }
  await countAttempt("receipt", user.id);
  // El hash para avisar «comprobante repetido» sale del archivo TAL COMO LLEGÓ (antes de comprimir).
  const sha256 = createHash("sha256").update(raw).digest("hex");
  // Sprint 10 · §12: las fotos se comprimen (2000 px, WebP, sin metadatos); el PDF va tal cual.
  let bytes = raw;
  let mime = sniffed;
  if (sniffed !== "application/pdf") {
    const out = await processImage(raw, "receipt");
    if ("error" in out) return { error: out.error.replace("La foto", "El comprobante") };
    bytes = out.bytes;
    mime = out.mime;
  }

  const supabase = await serverSupabase();
  const { data: prefix, error: prefixError } = await supabase.rpc("transfer_upload_prefix", { p_slug: studio.slug, p_transfer: transfer.data });
  if (prefixError || typeof prefix !== "string" || !prefix) return { error: "Este pago ya no espera comprobante." };
  const path = `${prefix}${randomUUID()}.${RECEIPT_EXT[mime]}`;
  const { error: upError } = await supabase.storage.from("transfer-receipts").upload(path, bytes, { contentType: mime, upsert: false });
  if (upError) {
    console.error("upload transfer receipt", upError.message);
    return { error: "No pudimos subir el comprobante. Probá de nuevo." };
  }
  // Firma del servidor (S8): la base solo registra lo que pasó por esta revisión.
  const signature = signReceipt(receiptMessage({ kind: "transfer", transferId: transfer.data, path, sha256, mime, size: bytes.length }));
  if (!signature) {
    reportError("Comprobantes: falta RECEIPT_SIGNING_KEY");
    return { error: SIGNING_MISSING };
  }
  const { error } = await supabase.rpc("submit_transfer_receipt", {
    p_slug: studio.slug, p_transfer: transfer.data, p_path: path, p_mime: mime, p_size: bytes.length, p_sha256: sha256, p_signature: signature,
  });
  if (error) return { error: userFacingDbError(error) };
  redirect(`${back(kind.data, code.data)}?comprobante=1`);
}
