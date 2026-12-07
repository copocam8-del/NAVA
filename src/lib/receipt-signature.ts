import "server-only";
import { createHmac } from "node:crypto";

/**
 * Firma del servidor en los comprobantes (Sprint 10 · S8, D15). Después de revisar el archivo,
 * comprimirlo y calcular su hash, la app firma lo que va a registrar; la base solo lo acepta con
 * una firma válida (misma clave en el Vault: `cleo_receipt_key`). Así nadie puede registrar un
 * comprobante salteando la revisión, aunque tenga la clave pública de Supabase.
 */

export function receiptMessage(parts: { kind: "transfer"; transferId: string; path: string; sha256: string; mime: string; size: number }
  | { kind: "cash"; tenantId: string; path: string; mime: string; size: number }): string {
  return parts.kind === "transfer"
    ? ["transfer", parts.transferId, parts.path, parts.sha256.toLowerCase(), parts.mime, String(parts.size)].join("|")
    : ["cash", parts.tenantId, parts.path, parts.mime, String(parts.size)].join("|");
}

/** HMAC-SHA256 en hex, o null si falta la clave (RECEIPT_SIGNING_KEY, 32+ caracteres). */
export function signReceipt(message: string, key = process.env.RECEIPT_SIGNING_KEY): string | null {
  if (!key || key.length < 32) return null;
  return createHmac("sha256", key).update(message, "utf8").digest("hex");
}

export const SIGNING_MISSING = "No pudimos registrar el comprobante en este momento. Avisale a la barbería.";
