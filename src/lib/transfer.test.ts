import { describe, expect, it } from "vitest";
import {
  formatCbu, normalizeCbu, rejectSchema, resubmitSchema, sniffReceiptMime, transferAccountSchema, transferLabel, validAlias, validCbu,
} from "./transfer";

const bytes = (...b: number[]) => new Uint8Array(b);

describe("CBU/CVU", () => {
  it("acepta uno con los dígitos verificadores correctos (también pegado con espacios)", () => {
    expect(validCbu("2850590940090418135201")).toBe(true);
    expect(validCbu("2850 5909 4009 0418 1352 01")).toBe(true);
  });
  it("rechaza un número mal escrito, de largo distinto o con letras", () => {
    expect(validCbu("2850590940090418135202")).toBe(false);
    expect(validCbu("2850590840090418135201")).toBe(false);
    expect(validCbu("285059094009041813520")).toBe(false);
    expect(validCbu("28505909400904181352a1")).toBe(false);
  });
  it("normaliza y muestra en bloques", () => {
    expect(normalizeCbu("2850-5909 4009")).toBe("285059094009");
    expect(formatCbu("2850590940090418135201")).toBe("2850 5909 4009 0418 1352 01");
  });
});

describe("alias", () => {
  it("de 6 a 20 letras, números, puntos o guiones", () => {
    expect(validAlias("lavalle.barber")).toBe(true);
    expect(validAlias("LAVALLE-MP")).toBe(true);
    expect(validAlias("corto")).toBe(false);
    expect(validAlias("con espacio")).toBe(false);
    expect(validAlias("abcdefghijklmnopqrstu")).toBe(false);
  });
});

describe("datos de la cuenta", () => {
  it("pide titular y alias o CBU", () => {
    expect(transferAccountSchema.safeParse({ holder_name: "Lavalle SRL", alias: "", cbu: "", bank_name: "" }).success).toBe(false);
    expect(transferAccountSchema.safeParse({ holder_name: "F", alias: "lavalle.barber", cbu: "", bank_name: "" }).success).toBe(false);
    const ok = transferAccountSchema.safeParse({ holder_name: " Lavalle SRL ", alias: "", cbu: "2850 5909 4009 0418 1352 01", bank_name: "" });
    expect(ok.success && ok.data).toEqual({ holder_name: "Lavalle SRL", alias: null, cbu: "2850590940090418135201", bank_name: null });
  });
  it("avisa un CBU mal escrito", () => {
    const r = transferAccountSchema.safeParse({ holder_name: "Lavalle SRL", alias: "", cbu: "2850590940090418135202", bank_name: "" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toMatch(/CBU\/CVU no es válido/);
  });
});

describe("rechazar y pedir otro comprobante", () => {
  it("«Otro» pide texto", () => {
    expect(rejectSchema.safeParse({ reason: "other", note: "" }).success).toBe(false);
    expect(rejectSchema.safeParse({ reason: "other", note: "Es de otra compra" }).success).toBe(true);
    expect(rejectSchema.safeParse({ reason: "not_received", note: "" }).success).toBe(true);
    expect(rejectSchema.safeParse({ reason: "cualquiera", note: "" }).success).toBe(false);
  });
  it("pedir otro pide motivo", () => {
    expect(resubmitSchema.safeParse({ reason: "no" }).success).toBe(false);
    expect(resubmitSchema.safeParse({ reason: "La foto está cortada" }).success).toBe(true);
  });
});

describe("comprobante", () => {
  it("reconoce el tipo por el contenido", () => {
    expect(sniffReceiptMime(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffReceiptMime(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe("image/png");
    expect(sniffReceiptMime(new TextEncoder().encode("%PDF-1.7 ..."))).toBe("application/pdf");
    expect(sniffReceiptMime(new TextEncoder().encode("GIF89a"))).toBeNull();
    expect(sniffReceiptMime(new TextEncoder().encode("<html>"))).toBeNull();
  });
});

describe("estados", () => {
  it("dice «Sin verificar» y «Esperando otro comprobante»", () => {
    expect(transferLabel("verifying")).toBe("Verificando transferencia");
    expect(transferLabel("verifying", { unverified: true })).toBe("Sin verificar");
    expect(transferLabel("awaiting_receipt", { resubmit: true })).toBe("Esperando otro comprobante");
    expect(transferLabel("rejected")).toBe("Transferencia rechazada");
  });
});
