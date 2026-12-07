import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * En producción no puede existir ninguna forma de simular un pago (Sprint 4, §7).
 * La simulación vive solo en supabase/seed.sql (que nunca va a producción).
 */
const migrationsDir = join(__dirname, "../../supabase/migrations");
const migrations = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql"));

describe("sin pagos falsos en producción", () => {
  it.each(migrations)("%s no crea funciones de simulación ni esquemas de desarrollo", (file) => {
    const sql = readFileSync(join(migrationsDir, file), "utf8").toLowerCase();
    expect(sql).not.toMatch(/simulate|simular|create\s+schema\s+(if\s+not\s+exists\s+)?dev\b/);
  });

  it("la simulación existe solo en el seed de desarrollo", () => {
    const seed = readFileSync(join(__dirname, "../../supabase/seed.sql"), "utf8");
    expect(seed).toContain("dev_simulate_deposit_payment");
    expect(seed).toContain("dev_simulate_order_payment");
  });

  it("app.confirm_deposit_payment no se otorga a anon ni a authenticated", () => {
    const sql = migrations.map((f) => readFileSync(join(migrationsDir, f), "utf8")).join("\n");
    expect(sql).toMatch(/revoke execute on function app\.confirm_deposit_payment\([^)]*\) from public, anon, authenticated/);
    expect(sql).not.toMatch(/grant execute on function app\.confirm_deposit_payment\([^)]*\) to [^;]*(anon|authenticated)/);
  });

  it("app.confirm_order_payment (tienda) no se otorga a anon ni a authenticated", () => {
    const sql = migrations.map((f) => readFileSync(join(migrationsDir, f), "utf8")).join("\n");
    expect(sql).toMatch(/revoke execute on function app\.confirm_order_payment\([^)]*\) from public, anon, authenticated/);
    expect(sql).not.toMatch(/grant execute on function app\.confirm_order_payment\([^)]*\) to [^;]*(anon|authenticated)/);
  });
});

/** Sprint 10 (§7): nada de desarrollo puede llegar a producción. */
describe("producción limpia", () => {
  const seed = readFileSync(join(__dirname, "../../supabase/seed.sql"), "utf8");

  it.each(migrations)("%s no crea funciones dev_*, cuentas .test ni contraseñas de prueba", (file) => {
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    expect(sql).not.toMatch(/function\s+(public|app)\.dev_/i);
    expect(sql).not.toMatch(/@[a-z0-9.-]+\.test\b/i);
    expect(sql).not.toMatch(/CleoDev/i);
  });

  it("el seed empieza con la traba de producción y exige SEED_PASSWORD", () => {
    const firstStatement = seed.replace(/^(--[^\n]*\n|\s*\n)*/, "");
    expect(firstStatement.startsWith("do $$")).toBe(true);
    const guard = firstStatement.slice(0, firstStatement.indexOf("end $$;"));
    expect(guard).toContain("app.environment() = 'production'");
    expect(guard).toContain("current_setting('cleo.seed_password', true)");
  });

  it("el seed no tiene ninguna contraseña escrita", () => {
    expect(seed).not.toMatch(/crypt\('[^']+'/);
    expect(seed).not.toMatch(/CleoDev/);
  });

  it("las funciones dev_* del seed se niegan en producción", () => {
    const fns = seed.split(/create or replace function public\.dev_/).slice(1);
    expect(fns.length).toBe(3);
    for (const fn of fns) expect(fn.slice(0, fn.indexOf("end $$;"))).toContain("app.environment() = 'production'");
  });

  it(".env.example deja el pago simulado apagado", () => {
    const example = readFileSync(join(__dirname, "../../.env.example"), "utf8");
    expect(example).toMatch(/^NEXT_PUBLIC_ENABLE_SIMULATED_PAYMENTS=false$/m);
  });
});
