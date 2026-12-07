/**
 * Freno para el webhook de Mercado Pago (Sprint 10 · S16). En memoria, por instancia: alcanza
 * para cortar a quien manda avisos con firma inválida una y otra vez sin tocar la base.
 *
 * Nunca frena avisos bien firmados (perder uno sería perder un pago); solo cuenta los rechazos.
 */
export const INVALID_LIMIT = 60;
export const WINDOW_MS = 60_000;
const MAX_KEYS = 5_000;

export class InvalidSignatureCounter {
  private hits = new Map<string, { count: number; since: number }>();

  constructor(private readonly limit = INVALID_LIMIT, private readonly windowMs = WINDOW_MS) {}

  /** ¿Esta IP ya pasó el tope de firmas inválidas en la ventana? */
  blocked(ip: string, now = Date.now()): boolean {
    const h = this.hits.get(ip);
    if (!h) return false;
    if (now - h.since > this.windowMs) {
      this.hits.delete(ip);
      return false;
    }
    return h.count >= this.limit;
  }

  /** Anota una firma inválida de esta IP. */
  record(ip: string, now = Date.now()): void {
    const h = this.hits.get(ip);
    if (!h || now - h.since > this.windowMs) {
      if (this.hits.size >= MAX_KEYS) this.hits.clear();
      this.hits.set(ip, { count: 1, since: now });
    } else {
      h.count++;
    }
  }
}

/** Tope del cuerpo de un aviso: se mira `content-length` antes de leerlo. */
export const MAX_WEBHOOK_BYTES = 20_000;

export function tooLarge(contentLength: string | null): boolean {
  const n = Number(contentLength ?? "0");
  return Number.isFinite(n) && n > MAX_WEBHOOK_BYTES;
}
