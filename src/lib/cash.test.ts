import { describe, expect, it } from "vitest";
import { changeFor, differenceText, movementTitle, sumDenominations } from "@/lib/cash-labels";
import { parseCharge, parseClose, parseMovement } from "@/lib/cash-schemas";
import { csvLine } from "@/lib/payment-labels";

const fmt = (m: number) => `$ ${m / 100}`;

describe("caja: cuentas de pantalla", () => {
  it("vuelto solo si alcanza", () => {
    expect(changeFor(2000000, 1500000)).toBe(500000);
    expect(changeFor(1500000, 1500000)).toBe(0);
    expect(changeFor(1000000, 1500000)).toBeNull();
    expect(changeFor(null, 1500000)).toBeNull();
  });
  it("contador de billetes", () => {
    expect(sumDenominations({ "20000": 2, "1000": "3", "100": "" })).toBe((40000 + 3000) * 100);
    expect(sumDenominations({ "20000": -1, "1000": 1.5, "500": "x" })).toBe(0);
  });
  it("diferencias", () => {
    expect(differenceText(0, fmt)).toBe("Coincide");
    expect(differenceText(-10000, fmt)).toBe("Faltan $ 100");
    expect(differenceText(5000, fmt)).toBe("Sobran $ 50");
  });
  it("títulos del libro", () => {
    expect(movementTitle({ kind: "cash_difference", method: "cash", amount_minor: -1 })).toBe("Faltante");
    expect(movementTitle({ kind: "appointment_payment", method: "client_credit", amount_minor: 1 })).toBe("Cobro del turno con saldo a favor");
    expect(movementTitle({ kind: "expense", method: "cash", amount_minor: -1 })).toBe("Gasto");
  });
});

describe("caja: validación de formularios", () => {
  it("cobro combinado con adicional y descuento", () => {
    const r = parseCharge({
      expected_due: "750000", method_0: "cash", amount_0: "5.000", method_1: "transfer", amount_1: "2.500,50",
      extra_amount: "2.000", extra_desc: "Diseño", discount_amount: "1.000", discount_reason: "Frecuente",
    });
    expect(r.ok && r.data).toEqual({
      expectedDue: 750000,
      lines: [{ method: "cash", amount_minor: 500000 }, { method: "transfer", amount_minor: 250050 }],
      adjustments: [
        { kind: "extra", amount_minor: 200000, description: "Diseño" },
        { kind: "discount", amount_minor: 100000, description: "Frecuente" },
      ],
    });
  });
  it("cobro: rechaza medios repetidos, inválidos, montos raros y vacío", () => {
    expect(parseCharge({ expected_due: "1", method_0: "cash", amount_0: "1", method_1: "cash", amount_1: "2" }).ok).toBe(false);
    expect(parseCharge({ expected_due: "1", method_0: "mercadopago_online", amount_0: "1" }).ok).toBe(false);
    expect(parseCharge({ expected_due: "1", method_0: "cash", amount_0: "-5" }).ok).toBe(false);
    expect(parseCharge({ expected_due: "1", method_0: "cash", amount_0: "0" }).ok).toBe(false);
    expect(parseCharge({ expected_due: "1" }).ok).toBe(false);
    expect(parseCharge({ expected_due: "abc", method_0: "cash", amount_0: "1" }).ok).toBe(false);
    expect(parseCharge({ expected_due: "1", discount_amount: "100", discount_reason: "x" }).ok).toBe(false);
  });
  it("saldo a favor como medio", () => {
    const r = parseCharge({ expected_due: "750000", method_0: "client_credit", amount_0: "3.000" });
    expect(r.ok && r.data.lines).toEqual([{ method: "client_credit", amount_minor: 300000 }]);
  });
  it("gasto, ingreso y retiro", () => {
    const cat = "0a1b2c3d-0000-4000-a000-000000000001";
    expect(parseMovement({ kind: "expense", category: cat, method: "cash", amount: "3.500", description: "  Algodón  y acetona " }))
      .toEqual({ ok: true, data: { kind: "expense", category: cat, method: "cash", amount_minor: 350000, description: "Algodón y acetona", receipt_date: null } });
    expect(parseMovement({ kind: "expense", category: cat, method: "cash", amount: "3.500", description: "" }).ok).toBe(false);
    expect(parseMovement({ kind: "withdrawal", category: cat, method: "cash", amount: "1.000", description: "" }).ok).toBe(true);
    expect(parseMovement({ kind: "expense", category: "x", method: "cash", amount: "1", description: "a" }).ok).toBe(false);
    expect(parseMovement({ kind: "robo", category: cat, method: "cash", amount: "1", description: "a" }).ok).toBe(false);
  });
  it("cierre", () => {
    expect(parseClose({ count_cash: "14.900", count_transfer: "0", withdrawn: "10.000", note: "" }))
      .toEqual({ ok: true, data: { counts: { cash: 1490000, transfer: 0 }, withdrawn: 1000000, note: null } });
    expect(parseClose({ count_transfer: "0" }).ok).toBe(false);
    expect(parseClose({ count_cash: "100", withdrawn: "200" }).ok).toBe(false);
  });
});

describe("caja: CSV", () => {
  it("escapa fórmulas en descripciones de la barbería", () => {
    expect(csvLine(["=HYPERLINK(\"x\")", "-1500,00", "+54 11"])).toBe(`"'=HYPERLINK(""x"")";-1500,00;'+54 11`);
  });
});
