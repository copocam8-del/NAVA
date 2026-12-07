/**
 * Reglas del límite de intentos (puras, testeables).
 * docs/acceso-clientas-plan.md A7 y docs/sprint-10-plan.md §4.
 *
 * `email` es la clave principal de cada regla: el email (ingresos, registro, recuperación),
 * la cuenta (comprobantes, subidas, código de dos pasos) o el token (invitaciones).
 */
export type ThrottleKind =
  | "login" | "signup" | "recover" | "receipt"
  | "staff_login" | "staff_recover" | "platform_login" | "mfa" | "invite" | "upload";

export const LIMITS: Record<ThrottleKind, { email: number; ip: number; windowSeconds: number }> = {
  login: { email: 5, ip: 30, windowSeconds: 15 * 60 },
  signup: { email: 3, ip: 10, windowSeconds: 60 * 60 },
  recover: { email: 3, ip: 10, windowSeconds: 60 * 60 },
  // Comprobantes de transferencia (Sprint 9 · T9): por cuenta y por IP
  receipt: { email: 12, ip: 40, windowSeconds: 60 * 60 },
  // Sprint 10 (S1): panel, Cleo Admin, recuperación del panel, código de dos pasos,
  // invitaciones y subidas del panel.
  staff_login: { email: 5, ip: 30, windowSeconds: 15 * 60 },
  staff_recover: { email: 3, ip: 10, windowSeconds: 60 * 60 },
  platform_login: { email: 3, ip: 10, windowSeconds: 15 * 60 },
  mfa: { email: 5, ip: 30, windowSeconds: 15 * 60 },
  invite: { email: 10, ip: 20, windowSeconds: 60 * 60 },
  upload: { email: 60, ip: 200, windowSeconds: 60 * 60 },
};

/** Texto de la clave antes del hash (el email normalizado o la IP). */
export function throttleKey(kind: ThrottleKind, by: "email" | "ip", value: string): string {
  return `cleo-auth:${kind}:${by}:${value.trim().toLowerCase()}`;
}

const IP_RE = /^[0-9a-fA-F:.]{2,45}$/;

/** IP privada, local o de documentación (la de un proxy interno, no la de la persona). */
export function isPrivateIp(ip: string): boolean {
  const v = ip.trim().toLowerCase().replace(/^::ffff:/, "");
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v)) {
    const [a, b] = v.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  return v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
}

/**
 * IP de la persona (Sprint 10 · S6). El primer valor de `x-forwarded-for` lo puede escribir
 * quien llama, así que no sirve:
 *   1. Si `CLIENT_IP_HEADER` nombra un encabezado que pone el proxy de confianza (por ejemplo
 *      `true-client-ip` o `cf-connecting-ip`), se usa ese.
 *   2. Si no, la entrada MÁS A LA DERECHA de `x-forwarded-for` que no sea una IP privada: la
 *      agregó el último proxy público, no la persona.
 *   3. Si no hay, una clave común ("desconocida"), que igual limita.
 * En el primer despliegue se confirma con /api/salud?diagnostico=ip (docs/lanzamiento.md).
 */
export function clientIpFrom(h: { get(name: string): string | null }, trustedHeader?: string | null): string {
  if (trustedHeader) {
    const v = h.get(trustedHeader.trim().toLowerCase())?.split(",")[0]?.trim() ?? "";
    if (IP_RE.test(v)) return v;
  }
  const chain = (h.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter((s) => IP_RE.test(s));
  for (let i = chain.length - 1; i >= 0; i--) if (!isPrivateIp(chain[i])) return chain[i];
  const real = h.get("x-real-ip")?.trim() ?? "";
  if (IP_RE.test(real) && !isPrivateIp(real)) return real;
  return chain[chain.length - 1] ?? "desconocida";
}

/** "Esperá 15 minutos" / "Esperá 1 minuto". */
export function waitMessage(seconds: number): string {
  const min = Math.max(1, Math.ceil(seconds / 60));
  return `Hubo demasiados intentos. Esperá ${min} ${min === 1 ? "minuto" : "minutos"} y probá de nuevo.`;
}

/** Si la base no responde, no se deja intentar (S7): un minuto de espera. */
export const FAIL_CLOSED_SECONDS = 60;
