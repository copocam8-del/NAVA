/**
 * Reglas de la verificación en dos pasos (Sprint 10 · §5, D2–D4). Puras y testeables; la base
 * aplica las mismas (app.session_mfa_fresh, app.role_requires_mfa).
 */

/** Roles del sistema que exigen los dos pasos: dueño y encargado. */
export const MFA_ROLES = ["owner", "manager"] as const;

/** Cada cuánto se vuelve a pedir el código (D3). */
export const MFA_MAX_AGE_DAYS = 30;

export function roleRequiresMfa(roleKey: string | null | undefined): boolean {
  return (MFA_ROLES as readonly string[]).includes(roleKey ?? "");
}

export type AuthMethod = { method: string; timestamp: number };

/** ¿La sesión pasó por el código (aal2) hace menos de 30 días? */
export function isMfaFresh(aal: string | null | undefined, methods: readonly AuthMethod[] | null | undefined, nowMs = Date.now()): boolean {
  if (aal !== "aal2") return false;
  const last = Math.max(0, ...(methods ?? []).filter((m) => m.method === "totp" || m.method === "mfa/totp").map((m) => Number(m.timestamp) || 0));
  return last * 1000 >= nowMs - MFA_MAX_AGE_DAYS * 86_400_000;
}

/** Código de 6 dígitos (se aceptan espacios en el medio, como lo muestran las apps). */
export function parseTotpCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.replace(/\s+/g, "");
  return /^\d{6}$/.test(code) ? code : null;
}

/** Nombre para el celular («Mi celular», «Celular de respaldo»): 1 a 40 caracteres. */
export function factorName(raw: unknown, fallback: string): string {
  const v = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  return (v || fallback).slice(0, 40);
}
