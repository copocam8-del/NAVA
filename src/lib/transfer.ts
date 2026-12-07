import { z } from "zod";
import { detectImageType } from "./brand";

/**
 * Transferencias (Sprint 9): validación de los datos de la cuenta, textos y esquemas.
 * La base vuelve a validar todo (app.valid_cbu, app.valid_alias); acá es para avisar
 * antes de mandar el formulario.
 */

/** Saca espacios y guiones de un CBU/CVU pegado ("2850 5909 …"). */
export function normalizeCbu(raw: string): string {
  return raw.replace(/[\s-]/g, "");
}

/** CBU/CVU: 22 números con los dos dígitos verificadores (bloques de 8 y de 14). */
export function validCbu(raw: string): boolean {
  const cbu = normalizeCbu(raw);
  if (!/^\d{22}$/.test(cbu)) return false;
  const d = cbu.split("").map(Number);
  const w1 = [7, 1, 3, 9, 7, 1, 3];
  const w2 = [3, 9, 7, 1, 3, 9, 7, 1, 3, 9, 7, 1, 3];
  const s1 = w1.reduce((acc, w, i) => acc + w * d[i], 0);
  if ((10 - (s1 % 10)) % 10 !== d[7]) return false;
  const s2 = w2.reduce((acc, w, i) => acc + w * d[8 + i], 0);
  return (10 - (s2 % 10)) % 10 === d[21];
}

/** Alias: de 6 a 20 letras, números, puntos o guiones. */
export function validAlias(alias: string): boolean {
  return /^[A-Za-z0-9.-]{6,20}$/.test(alias);
}

/** "2850590940090418135201" → "2850 5909 4009 0418 1352 01" (más fácil de leer y comparar). */
export function formatCbu(cbu: string): string {
  return normalizeCbu(cbu).replace(/(\d{4})(?=\d)/g, "$1 ");
}

const optionalText = z.string().trim().transform((v) => v || null);

export const transferAccountSchema = z
  .object({
    holder_name: z.string().trim().min(2, "Escribí el nombre del titular de la cuenta.").max(80, "El titular puede tener hasta 80 caracteres."),
    alias: optionalText.refine((v) => v === null || validAlias(v), "El alias tiene que tener de 6 a 20 letras, números, puntos o guiones."),
    cbu: optionalText
      .transform((v) => (v === null ? null : normalizeCbu(v)))
      .refine((v) => v === null || validCbu(v), "El CBU/CVU no es válido: tiene que tener 22 números. Revisalo, puede haber un número mal escrito."),
    bank_name: optionalText.refine((v) => v === null || (v.length >= 2 && v.length <= 60), "El banco o billetera puede tener de 2 a 60 caracteres."),
  })
  .refine((v) => v.alias !== null || v.cbu !== null, { message: "Cargá el alias o el CBU/CVU (conviene cargar los dos).", path: ["alias"] });

export type TransferAccount = { holder_name: string; alias: string | null; cbu: string | null; bank_name: string | null };

export const REJECT_REASONS = {
  not_received: "No me llegó la transferencia",
  amount_mismatch: "El monto no coincide",
  wrong_receipt: "El comprobante no corresponde a esta reserva o pedido",
  other: "Otro motivo",
} as const;
export type RejectReason = keyof typeof REJECT_REASONS;

/** Lo que lee el cliente cuando la barbería rechaza. */
export const REJECT_FOR_CLIENT: Record<RejectReason, string> = {
  not_received: "La barbería no encontró la transferencia en su cuenta.",
  amount_mismatch: "El monto de la transferencia no coincide con el que había que pagar.",
  wrong_receipt: "El comprobante no corresponde a esta reserva o pedido.",
  other: "",
};

export const rejectSchema = z
  .object({
    reason: z.enum(["not_received", "amount_mismatch", "wrong_receipt", "other"], { error: "Elegí el motivo del rechazo." }),
    note: optionalText.refine((v) => v === null || (v.length >= 3 && v.length <= 200), "El motivo puede tener de 3 a 200 caracteres."),
  })
  .refine((v) => v.reason !== "other" || v.note !== null, { message: "Escribí el motivo: el cliente lo va a ver.", path: ["note"] });

export const resubmitSchema = z.object({
  reason: z.string().trim().min(3, "Contale al cliente qué pasa con el comprobante (de 3 a 200 caracteres).").max(200, "El motivo puede tener hasta 200 caracteres."),
});

export type TransferStatus = "awaiting_receipt" | "verifying" | "confirmed" | "rejected" | "expired" | "cancelled";

/** Estado para el equipo (pastillas del panel). */
export function transferLabel(status: TransferStatus, opts: { unverified?: boolean; resubmit?: boolean } = {}): string {
  if (status === "verifying") return opts.unverified ? "Sin verificar" : "Verificando transferencia";
  if (status === "awaiting_receipt") return opts.resubmit ? "Esperando otro comprobante" : "Esperando comprobante";
  return { confirmed: "Transferencia confirmada", rejected: "Transferencia rechazada", expired: "Venció sin comprobante", cancelled: "Pagó por otro medio" }[status];
}

export const RECEIPT_MIMES = ["image/png", "image/jpeg", "image/webp", "application/pdf"] as const;
export const RECEIPT_MAX_BYTES = 3 * 1024 * 1024;

/** Tipo real del archivo por sus primeros bytes (no por el nombre ni lo que dice el navegador). */
export function sniffReceiptMime(bytes: Uint8Array): (typeof RECEIPT_MIMES)[number] | null {
  const img = detectImageType(bytes);
  if (img) return ({ png: "image/png", jpg: "image/jpeg", webp: "image/webp" } as const)[img];
  return bytes.length > 4 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-" ? "application/pdf" : null;
}

export const RECEIPT_EXT: Record<(typeof RECEIPT_MIMES)[number], string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "application/pdf": "pdf",
};
