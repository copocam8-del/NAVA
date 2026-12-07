/**
 * Evaluación de la ruta de salud (Sprint 10 · §8). Pura y testeable.
 */
export type HealthReport = {
  db: boolean;
  now: string;
  cron: { job: string; last_ok: string | null; last_fail: string | null }[] | null;
  stuck_notifications: number;
  environment: { environment: string; marked: boolean; dev_functions: string[]; test_accounts: number; seed_tenants: number };
};

const t = (s: string | null) => (s ? Date.parse(s) : 0);

export function evaluateHealth(r: HealthReport, production: boolean): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  const now = t(r.now) || Date.now();
  for (const j of r.cron ?? []) {
    if (j.last_fail && t(j.last_fail) > t(j.last_ok)) problems.push(`La tarea ${j.job} está fallando`);
  }
  const reconcile = r.cron?.find((j) => j.job === "cleo-payments-reconcile");
  if (production && reconcile && now - t(reconcile.last_ok) > 30 * 60_000) problems.push("La revisión de pagos no corre hace más de 30 minutos");
  if (r.stuck_notifications > 0) problems.push(`${r.stuck_notifications} avisos de Mercado Pago sin procesar hace más de 30 minutos`);
  const e = r.environment;
  if (production) {
    if (e.environment !== "production") problems.push("La base de producción no está marcada como producción");
    if (e.dev_functions.length > 0) problems.push(`Hay funciones de desarrollo en producción: ${e.dev_functions.join(", ")}`);
    if (e.test_accounts > 0) problems.push(`Hay ${e.test_accounts} cuentas de prueba en producción`);
    if (e.seed_tenants > 0) problems.push("Hay barberías del seed en producción");
  } else if (e.environment === "production") {
    problems.push("La app de desarrollo apunta a una base marcada como producción");
  }
  return { ok: problems.length === 0, problems };
}
