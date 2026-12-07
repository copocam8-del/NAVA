import { describe, expect, it } from "vitest";
import { billingTone, formatMb, invitationUrl, isValidStudioSlug, suggestSlug, whatsappInvite } from "./platform";

describe("NAVA Admin (Sprint 11)", () => {
  it("sugiere la dirección a partir del nombre", () => {
    expect(suggestSlug("Estética Lú & Co")).toBe("estetica-lu-co");
    expect(suggestSlug("  Uñas de Ñandú  ")).toBe("unas-de-nandu");
    expect(suggestSlug("Barbería Lavalle")).toBe("barberia-lavalle");
    expect(suggestSlug("x".repeat(80))).toHaveLength(63);
  });

  it("valida la dirección como la base", () => {
    expect(isValidStudioSlug("lavalle")).toBe(true);
    expect(isValidStudioSlug("ab")).toBe(false);
    expect(isValidStudioSlug("admin")).toBe(false);
    expect(isValidStudioSlug("xn--abc")).toBe(false);
    expect(isValidStudioSlug("-mal")).toBe(false);
  });

  it("link de invitación y WhatsApp", () => {
    const url = invitationUrl("nuevo", "cleosuite.com.ar", "abc");
    expect(url).toBe("https://nuevo.cleosuite.com.ar/admin/invitacion?token=abc");
    expect(invitationUrl("nuevo", "localhost:3000", "abc")).toMatch(/^http:\/\/nuevo\.localhost:3000/);
    expect(whatsappInvite(url, "Nuevo", "+54 9 11 5555-0000")).toMatch(/^https:\/\/wa\.me\/5491155550000\?text=/);
    expect(whatsappInvite(url, "Nuevo", "")).toMatch(/^https:\/\/wa\.me\/\?text=/);
    expect(decodeURIComponent(whatsappInvite(url, "Nuevo"))).toContain(url);
  });

  it("colores del estado del abono", () => {
    expect(billingTone("vencido", "active")).toBe("cancel");
    expect(billingTone("por_vencer", "active")).toBe("pending");
    expect(billingTone("sin_abono", "trial")).toBe("neutral");
    expect(billingTone("al_dia", "active")).toBe("ok");
  });

  it("formatea megas", () => {
    expect(formatMb(1024 * 1024 * 12.34)).toMatch(/^12,3 MB$/);
  });
});
