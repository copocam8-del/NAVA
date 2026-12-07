import { z } from "zod";
import { isStudioMethod, STUDIO_METHODS } from "@/lib/cash-labels";
import { parseMoneyToMinor } from "@/lib/money";

/**
 * Validación del lado del servidor de los formularios de la caja (Sprint 8). La base
 * vuelve a validar todo: acá se arman los datos y se devuelven errores comprensibles.
 */

type Input = Record<string, FormDataEntryValue | string | null | undefined>;
type Result<T> = { ok: true; data: T } | { ok: false; error: string };

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Monto de un campo ("12.500" o "12.500,50") → centavos (> 0). */
function amount(raw: unknown, what: string): Result<number> {
  const m = parseMoneyToMinor(str(raw));
  if (!m.ok) return { ok: false, error: `${what}: escribilo como 12.500 o 12.500,50.` };
  if (m.minor <= 0) return { ok: false, error: `${what}: tiene que ser mayor a cero.` };
  return { ok: true, data: m.minor };
}

export type ChargeLine = { method: string; amount_minor: number };
export type ChargeAdjustment = { kind: "extra" | "discount"; amount_minor: number; description: string };
export type ChargeInput = { lines: ChargeLine[]; adjustments: ChargeAdjustment[]; expectedDue: number };

/**
 * Cobro del turno. Campos: method_0..3 / amount_0..3 (líneas), extra_amount + extra_desc,
 * discount_amount + discount_reason, expected_due (el saldo que mostró la pantalla).
 */
export function parseCharge(fd: Input): Result<ChargeInput> {
  const expected = Number(str(fd.expected_due));
  if (!Number.isSafeInteger(expected) || expected < 0) return { ok: false, error: "Volvé a abrir el cobro." };

  const lines: ChargeLine[] = [];
  for (let i = 0; i < 4; i++) {
    const method = str(fd[`method_${i}`]);
    const raw = str(fd[`amount_${i}`]);
    if (!method && !raw) continue;
    if (!(isStudioMethod(method) || method === "client_credit")) return { ok: false, error: "Elegí el medio de pago." };
    if (!raw) continue;
    const a = amount(raw, "El monto");
    if (!a.ok) return a;
    if (lines.some((l) => l.method === method)) return { ok: false, error: "No repitas el medio de pago: sumá el monto en una sola línea." };
    lines.push({ method, amount_minor: a.data });
  }

  const adjustments: ChargeAdjustment[] = [];
  if (str(fd.extra_amount)) {
    const a = amount(fd.extra_amount, "El adicional");
    if (!a.ok) return a;
    const d = str(fd.extra_desc);
    if (d.length < 1 || d.length > 80) return { ok: false, error: "Escribí qué es el adicional (hasta 80 caracteres)." };
    adjustments.push({ kind: "extra", amount_minor: a.data, description: d });
  }
  if (str(fd.discount_amount)) {
    const a = amount(fd.discount_amount, "El descuento");
    if (!a.ok) return a;
    const r = str(fd.discount_reason);
    if (r.length < 3 || r.length > 200) return { ok: false, error: "Escribí el motivo del descuento (de 3 a 200 caracteres)." };
    adjustments.push({ kind: "discount", amount_minor: a.data, description: r });
  }
  if (lines.length === 0 && adjustments.length === 0) return { ok: false, error: "Indicá cuánto cobrás." };
  return { ok: true, data: { lines, adjustments, expectedDue: expected } };
}

export type MovementInput = {
  kind: "income" | "expense" | "withdrawal";
  category: string;
  method: string;
  amount_minor: number;
  description: string | null;
  receipt_date: string | null;
};

export function parseMovement(fd: Input): Result<MovementInput> {
  const kind = z.enum(["income", "expense", "withdrawal"]).safeParse(str(fd.kind));
  if (!kind.success) return { ok: false, error: "Tipo de movimiento inválido." };
  const category = z.uuid().safeParse(str(fd.category));
  if (!category.success) return { ok: false, error: "Elegí una categoría." };
  const method = str(fd.method);
  if (!isStudioMethod(method)) return { ok: false, error: "Elegí el medio de pago." };
  const a = amount(fd.amount, "El monto");
  if (!a.ok) return a;
  const description = str(fd.description).replace(/\s+/g, " ");
  if (kind.data !== "withdrawal" && !description) return { ok: false, error: "Escribí una descripción." };
  if (description.length > 200) return { ok: false, error: "La descripción puede tener hasta 200 caracteres." };
  const receipt = str(fd.receipt_date);
  if (receipt && !/^\d{4}-\d{2}-\d{2}$/.test(receipt)) return { ok: false, error: "La fecha del comprobante no es válida." };
  return {
    ok: true,
    data: { kind: kind.data, category: category.data, method, amount_minor: a.data, description: description || null, receipt_date: receipt || null },
  };
}

export type CloseInput = { counts: Record<string, number>; withdrawn: number; note: string | null };

/** Cierre: count_<medio> (cash obligatorio), withdrawn, note. Cero vale. */
export function parseClose(fd: Input): Result<CloseInput> {
  const counts: Record<string, number> = {};
  for (const m of STUDIO_METHODS) {
    const raw = str(fd[`count_${m}`]);
    if (!raw) continue;
    const parsed = raw === "0" ? { ok: true as const, minor: 0 } : parseMoneyToMinor(raw);
    if (!parsed.ok) return { ok: false, error: "Escribí los montos como 12.500 o 12.500,50." };
    counts[m] = parsed.minor;
  }
  if (counts.cash == null) return { ok: false, error: "Contá el efectivo." };
  const wRaw = str(fd.withdrawn);
  const w = !wRaw || wRaw === "0" ? { ok: true as const, minor: 0 } : parseMoneyToMinor(wRaw);
  if (!w.ok) return { ok: false, error: "El retiro: escribilo como 12.500." };
  if (w.minor > counts.cash) return { ok: false, error: "No podés retirar más efectivo del que contaste." };
  const note = str(fd.note).replace(/\s+/g, " ");
  if (note.length > 200) return { ok: false, error: "El motivo puede tener hasta 200 caracteres." };
  return { ok: true, data: { counts, withdrawn: w.minor, note: note || null } };
}

export const reasonSchema = z.string().trim().min(3, "Escribí el motivo (al menos 3 letras).").max(200, "El motivo puede tener hasta 200 caracteres.");
