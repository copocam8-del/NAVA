import { describe, expect, it } from "vitest";
import { InvalidSignatureCounter, tooLarge } from "./webhook-guard";

describe("freno del webhook (S16)", () => {
  it("bloquea a una IP después de N firmas inválidas en la ventana, y la libera después", () => {
    const c = new InvalidSignatureCounter(3, 1000);
    for (let i = 0; i < 3; i++) { expect(c.blocked("1.2.3.4", 0)).toBe(false); c.record("1.2.3.4", 0); }
    expect(c.blocked("1.2.3.4", 10)).toBe(true);
    expect(c.blocked("5.6.7.8", 10)).toBe(false);
    expect(c.blocked("1.2.3.4", 2000)).toBe(false);
  });

  it("mira content-length antes de leer", () => {
    expect(tooLarge("20001")).toBe(true);
    expect(tooLarge("500")).toBe(false);
    expect(tooLarge(null)).toBe(false);
  });
});
