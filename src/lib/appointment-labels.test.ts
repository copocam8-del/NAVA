import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EVENT_LABEL } from "./appointment-labels";

// Los tipos de evento que acepta la base: la última versión de la restricción appointment_events_type.
function eventTypesInDb(): string[] {
  const dir = join(process.cwd(), "supabase", "migrations");
  let last = "";
  for (const f of readdirSync(dir).sort()) {
    const sql = readFileSync(join(dir, f), "utf8");
    const m = [...sql.matchAll(/constraint appointment_events_type check \(event_type in \(([\s\S]*?)\)\)/g)].pop();
    if (m) last = m[1];
  }
  return [...last.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
}

describe("historial del turno", () => {
  it("cada tipo de evento de la base tiene su texto en castellano", () => {
    const types = eventTypesInDb();
    expect(types).toContain("assigned");
    expect(types.filter((t) => !EVENT_LABEL[t])).toEqual([]);
  });
});
