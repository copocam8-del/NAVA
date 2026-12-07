import { describe, expect, it } from "vitest";
import { factorName, isMfaFresh, parseTotpCode, roleRequiresMfa } from "./mfa-rules";

const now = Date.UTC(2026, 10, 17);
const daysAgo = (d: number) => Math.floor((now - d * 86_400_000) / 1000);

describe("dos pasos (Sprint 10 · §5)", () => {
  it("dueña y encargada los necesitan; recepción y profesional no", () => {
    expect(roleRequiresMfa("owner")).toBe(true);
    expect(roleRequiresMfa("manager")).toBe(true);
    expect(roleRequiresMfa("receptionist")).toBe(false);
    expect(roleRequiresMfa("professional")).toBe(false);
    expect(roleRequiresMfa(undefined)).toBe(false);
  });

  it("sesión verificada: aal2 con el código de hace menos de 30 días", () => {
    const pw = { method: "password", timestamp: daysAgo(0) };
    expect(isMfaFresh("aal2", [pw, { method: "totp", timestamp: daysAgo(1) }], now)).toBe(true);
    expect(isMfaFresh("aal2", [pw, { method: "totp", timestamp: daysAgo(29) }], now)).toBe(true);
    expect(isMfaFresh("aal2", [pw, { method: "totp", timestamp: daysAgo(31) }], now)).toBe(false);
    expect(isMfaFresh("aal1", [pw], now)).toBe(false);
    expect(isMfaFresh("aal2", [pw], now)).toBe(false);
    expect(isMfaFresh(null, null, now)).toBe(false);
  });

  it("código de 6 dígitos, con espacios en el medio", () => {
    expect(parseTotpCode("123456")).toBe("123456");
    expect(parseTotpCode("123 456")).toBe("123456");
    expect(parseTotpCode("12345")).toBeNull();
    expect(parseTotpCode("abcdef")).toBeNull();
    expect(parseTotpCode(null)).toBeNull();
  });

  it("nombre del celular", () => {
    expect(factorName("  Mi   iPhone ", "Mi celular")).toBe("Mi iPhone");
    expect(factorName("", "Mi celular")).toBe("Mi celular");
    expect(factorName("x".repeat(60), "y")).toHaveLength(40);
  });
});
