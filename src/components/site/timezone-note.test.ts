import { describe, expect, it } from "vitest";
import { sameClock } from "./timezone-note";

describe("aviso de zona horaria (B14)", () => {
  it("la misma zona con otro nombre no avisa", () => {
    expect(sameClock("America/Buenos_Aires", "America/Argentina/Buenos_Aires")).toBe(true);
    expect(sameClock("America/Argentina/Cordoba", "America/Argentina/Buenos_Aires")).toBe(true);
  });
  it("otra hora sí avisa", () => {
    expect(sameClock("America/Mexico_City", "America/Argentina/Buenos_Aires")).toBe(false);
    expect(sameClock("Europe/Madrid", "America/Argentina/Buenos_Aires")).toBe(false);
    expect(sameClock("Zona/Inventada", "America/Argentina/Buenos_Aires")).toBe(false);
  });
});
