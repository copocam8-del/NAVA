import { describe, expect, it } from "vitest";
import { emailConfig } from "./send";

describe("configuración de Resend (Sprint 10 · §10)", () => {
  it("apagado sin clave o sin remitente", () => {
    expect(emailConfig({})).toBeNull();
    expect(emailConfig({ RESEND_API_KEY: "re_x" })).toBeNull();
  });
  it("Resend real por defecto; el simulado solo en localhost", () => {
    expect(emailConfig({ RESEND_API_KEY: "re_x", EMAIL_FROM: "NAVA <turnos@cleosuite.com.ar>" })?.apiBase).toBe("https://api.resend.com");
    expect(emailConfig({ RESEND_API_KEY: "re_x", EMAIL_FROM: "x", RESEND_API_BASE_URL: "http://localhost:4020" })?.apiBase).toBe("http://localhost:4020");
    expect(emailConfig({ RESEND_API_KEY: "re_x", EMAIL_FROM: "x", RESEND_API_BASE_URL: "https://evil.com" })?.apiBase).toBe("https://api.resend.com");
  });
});
