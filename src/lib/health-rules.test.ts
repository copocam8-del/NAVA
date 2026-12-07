import { describe, expect, it } from "vitest";
import { evaluateHealth, type HealthReport } from "./health-rules";

const now = "2026-11-18T12:00:00Z";
const clean: HealthReport = {
  db: true, now,
  cron: [
    { job: "cleo-expire-holds", last_ok: "2026-11-18T11:59:00Z", last_fail: null },
    { job: "cleo-payments-reconcile", last_ok: "2026-11-18T11:50:00Z", last_fail: "2026-11-01T00:00:00Z" },
  ],
  stuck_notifications: 0,
  environment: { environment: "production", marked: true, dev_functions: [], test_accounts: 0, seed_tenants: 0 },
};

describe("salud (Sprint 10 · §8)", () => {
  it("producción limpia: ok", () => {
    expect(evaluateHealth(clean, true)).toEqual({ ok: true, problems: [] });
  });

  it("una tarea que falló después de su último éxito", () => {
    const r = { ...clean, cron: [{ job: "cleo-expire-holds", last_ok: "2026-11-18T10:00:00Z", last_fail: "2026-11-18T11:00:00Z" }] };
    expect(evaluateHealth(r, true).problems).toEqual(["La tarea cleo-expire-holds está fallando"]);
  });

  it("revisión de pagos parada", () => {
    const r = { ...clean, cron: [{ job: "cleo-payments-reconcile", last_ok: "2026-11-18T10:00:00Z", last_fail: null }] };
    expect(evaluateHealth(r, true).ok).toBe(false);
  });

  it("avisos de Mercado Pago trabados", () => {
    expect(evaluateHealth({ ...clean, stuck_notifications: 2 }, true).ok).toBe(false);
  });

  it("algo de desarrollo en producción (S4)", () => {
    const r = { ...clean, environment: { environment: "development", marked: false, dev_functions: ["public.dev_simulate_deposit_payment"], test_accounts: 28, seed_tenants: 2 } };
    expect(evaluateHealth(r, true).problems).toHaveLength(4);
  });

  it("desarrollo con datos de prueba: ok; desarrollo apuntando a producción: no", () => {
    const dev = { ...clean, environment: { environment: "development", marked: false, dev_functions: ["public.dev_x"], test_accounts: 28, seed_tenants: 2 } };
    expect(evaluateHealth(dev, false).ok).toBe(true);
    expect(evaluateHealth(clean, false).ok).toBe(false);
  });

  it("sin pg_cron (local) no es un problema", () => {
    expect(evaluateHealth({ ...clean, cron: null }, true).ok).toBe(true);
  });
});
