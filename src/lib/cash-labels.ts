/**
 * Textos y cuentas de la caja para mostrar (Sprint 8). Funciones puras: los importes
 * vienen de la base en centavos enteros; acá solo se muestran o se suman para la
 * pantalla (el vuelto y el contador de billetes). La base decide todo lo demás.
 */

/** Medios que se cobran y se cuentan en la barbería (K2), en el orden de los chips. */
export const STUDIO_METHODS = ["cash", "transfer", "debit_card", "credit_card", "mercadopago_studio"] as const;
export type StudioMethod = (typeof STUDIO_METHODS)[number];
export type ChargeMethod = StudioMethod | "client_credit";

export const METHOD_LABEL: Record<string, string> = {
  cash: "Efectivo",
  transfer: "Transferencia",
  debit_card: "Débito",
  credit_card: "Crédito",
  mercadopago_studio: "Mercado Pago (en la barbería)",
  mercadopago_online: "Mercado Pago online",
  client_credit: "Saldo a favor",
};

/** Etiqueta corta para chips. */
export const METHOD_SHORT: Record<string, string> = {
  ...METHOD_LABEL,
  mercadopago_studio: "Mercado Pago",
  mercadopago_online: "MP online",
};

export function isStudioMethod(v: unknown): v is StudioMethod {
  return typeof v === "string" && (STUDIO_METHODS as readonly string[]).includes(v);
}

/** Grupos de "Movimientos" (K19), en el orden de los chips. Los calcula la base (app.cash_group). */
export const GROUPS = [
  "deposit_online", "deposit_transfer", "deposit_in_studio", "appointment_payment", "shop_sale_online", "shop_sale_transfer", "refunds",
  "client_credit", "income", "expense", "withdrawal", "adjustments",
] as const;
export type CashGroup = (typeof GROUPS)[number];

export const GROUP_LABEL: Record<string, string> = {
  deposit_online: "Señas online",
  deposit_transfer: "Señas por transferencia",
  deposit_in_studio: "Señas en la barbería",
  appointment_payment: "Saldos de turnos",
  shop_sale_online: "Ventas de la tienda",
  shop_sale_transfer: "Ventas por transferencia",
  refunds: "Devoluciones",
  client_credit: "Saldo a favor usado",
  income: "Otros ingresos",
  expense: "Gastos",
  withdrawal: "Retiros",
  adjustments: "Diferencias y ajustes",
};

export const KIND_LABEL: Record<string, string> = {
  deposit_online: "Seña online",
  shop_sale_online: "Venta de la tienda",
  refund_online: "Devolución por Mercado Pago",
  chargeback: "Contracargo",
  deposit_transfer: "Seña por transferencia",
  shop_sale_transfer: "Venta de la tienda por transferencia",
  refund_transfer: "Devolución por transferencia",
  deposit_in_studio: "Seña cobrada en la barbería",
  refund_in_studio: "Devolución en la barbería",
  appointment_payment: "Cobro del turno",
  credit_used: "Saldo a favor usado en la seña",
  income: "Ingreso",
  expense: "Gasto",
  withdrawal: "Retiro",
  cash_difference: "Diferencia de caja",
  adjustment: "Ajuste",
  reversal: "Anulación",
};

/** Título de una fila del libro: "Cobro del turno · Efectivo". */
export function movementTitle(m: { kind: string; method: string; amount_minor: number; reason?: string | null }): string {
  if (m.kind === "cash_difference") return Number(m.amount_minor) < 0 ? "Faltante" : "Sobrante";
  if (m.kind === "appointment_payment" && m.method === "client_credit") return "Cobro del turno con saldo a favor";
  return KIND_LABEL[m.kind] ?? m.kind;
}

/** Tipo de categoría → texto. */
export const CATEGORY_KIND_LABEL: Record<string, string> = {
  expense: "Gastos",
  withdrawal: "Retiros y movimientos de plata",
  income: "Otros ingresos",
};

/** Lo que se registra desde "Registrar…" (?tipo=). */
export const MOVEMENT_TYPES = {
  gasto: { kind: "expense", title: "Registrar un gasto", button: "Guardar el gasto" },
  ingreso: { kind: "income", title: "Registrar otro ingreso", button: "Guardar el ingreso" },
  retiro: { kind: "withdrawal", title: "Registrar un retiro", button: "Guardar el retiro" },
} as const;
export type MovementType = keyof typeof MOVEMENT_TYPES;

export function isMovementType(v: unknown): v is MovementType {
  return typeof v === "string" && v in MOVEMENT_TYPES;
}

/** Vuelto del efectivo (solo pantalla): recibido − a cobrar, o null si no alcanza. */
export function changeFor(receivedMinor: number | null, chargeMinor: number): number | null {
  if (receivedMinor == null || !Number.isFinite(receivedMinor) || receivedMinor < chargeMinor) return null;
  return receivedMinor - chargeMinor;
}

/** Billetes y monedas para el contador del cierre (pesos). */
export const DENOMINATIONS = [20000, 10000, 2000, 1000, 500, 200, 100, 50, 20, 10] as const;

/** Suma del contador: {"20000": 3, "1000": 4} → centavos. Ignora cantidades inválidas. */
export function sumDenominations(counts: Record<string, number | string | null | undefined>): number {
  let total = 0;
  for (const d of DENOMINATIONS) {
    const raw = counts[String(d)];
    const n = typeof raw === "string" ? Number(raw.trim() || 0) : Number(raw ?? 0);
    if (Number.isInteger(n) && n > 0 && n <= 100000) total += n * d * 100;
  }
  return total;
}

/** Texto de una diferencia del cierre: "Faltan $ 100", "Sobran $ 50", "Coincide". */
export function differenceText(diffMinor: number, fmt: (minor: number) => string): string {
  if (diffMinor === 0) return "Coincide";
  return diffMinor < 0 ? `Faltan ${fmt(-diffMinor)}` : `Sobran ${fmt(diffMinor)}`;
}
