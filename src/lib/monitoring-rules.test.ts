import { describe, expect, it } from "vitest";
import { parseDsn, scrubPersonalData, shouldAlert } from "./monitoring-rules";

describe("filtro de datos personales (S20)", () => {
  it("borra emails, teléfonos, CBU, tokens y claves", () => {
    const t = scrubPersonalData(
      'Key (tenant_id, email)=(abc, sofia.perez@gmail.com) tel 11 5555-0000 cbu 0000003100010000000001 ' +
      'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop sb_secret_abcdefghijklmnop password=hunter22 ' +
      "bot123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw",
    );
    expect(t).not.toContain("sofia.perez@gmail.com");
    expect(t).not.toContain("5555-0000");
    expect(t).not.toContain("0000003100010000000001");
    expect(t).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(t).not.toContain("sb_secret_abcdefghijklmnop");
    expect(t).not.toContain("hunter22");
    expect(t).not.toContain("AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw");
    expect(t).toContain("[email]");
  });

  it("deja en paz lo que no es personal", () => {
    expect(scrubPersonalData("Error de base no esperado 42501 appointments_no_overlap")).toBe("Error de base no esperado 42501 appointments_no_overlap");
    expect(scrubPersonalData("turno 2026-11-18 a las 15:30")).toContain("2026-11-18");
  });
});

describe("Sentry", () => {
  it("arma la URL del envelope desde el DSN", () => {
    expect(parseDsn("https://abc123@o45.ingest.us.sentry.io/678")).toEqual({ publicKey: "abc123", envelopeUrl: "https://o45.ingest.us.sentry.io/api/678/envelope/" });
    expect(parseDsn("https://abc@evil.com/1")).toBeNull();
    expect(parseDsn("")).toBeNull();
  });
});

describe("tope de avisos", () => {
  it("uno por hora por tipo", () => {
    const m = new Map<string, number>();
    expect(shouldAlert(m, "webhook", 0)).toBe(true);
    expect(shouldAlert(m, "webhook", 60_000)).toBe(false);
    expect(shouldAlert(m, "backup", 60_000)).toBe(true);
    expect(shouldAlert(m, "webhook", 3_600_001)).toBe(true);
  });
});
