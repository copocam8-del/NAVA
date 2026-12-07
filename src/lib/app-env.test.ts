import { describe, expect, it } from "vitest";
import { appEnv, productionBlockers, productionWarnings, simulatedPaymentsEnabled } from "./app-env";

const prod = { APP_ENV: "production", NEXT_PUBLIC_ROOT_DOMAIN: "cleosuite.com.ar" };

describe("entorno (Sprint 10 · §7)", () => {
  it("producción solo con APP_ENV=production", () => {
    expect(appEnv({ APP_ENV: "production" })).toBe("production");
    expect(appEnv({ NODE_ENV: "production" })).toBe("development");
    expect(appEnv({})).toBe("development");
  });

  it("el pago simulado nunca en producción, aunque la variable esté prendida", () => {
    expect(simulatedPaymentsEnabled({ NEXT_PUBLIC_ENABLE_SIMULATED_PAYMENTS: "true" })).toBe(true);
    expect(simulatedPaymentsEnabled({ ...prod, NEXT_PUBLIC_ENABLE_SIMULATED_PAYMENTS: "true" })).toBe(false);
    expect(simulatedPaymentsEnabled({})).toBe(false);
  });

  it("producción limpia: no hay nada que impida arrancar", () => {
    expect(productionBlockers(prod)).toEqual([]);
  });

  it.each([
    ["NEXT_PUBLIC_ENABLE_SIMULATED_PAYMENTS", "true"],
    ["MP_API_BASE_URL", "http://localhost:4010"],
    ["MP_AUTH_BASE_URL", "http://localhost:4010"],
    ["SEED_PASSWORD", "x".repeat(20)],
    ["NEXT_PUBLIC_ROOT_DOMAIN", "localhost:3000"],
    ["NEXT_PUBLIC_TURNSTILE_SITE_KEY", "1x00000000000000000000AA"],
  ])("en producción, %s impide arrancar", (k, v) => {
    expect(productionBlockers({ ...prod, [k]: v })).toHaveLength(1);
  });

  it("en desarrollo nada lo impide", () => {
    expect(productionBlockers({ NEXT_PUBLIC_ENABLE_SIMULATED_PAYMENTS: "true", MP_API_BASE_URL: "http://localhost:4010" })).toEqual([]);
  });

  it("avisa las variables que faltan en producción", () => {
    expect(productionWarnings(prod)).toContain("Falta CRON_SECRET");
    expect(productionWarnings({})).toEqual([]);
  });
});
