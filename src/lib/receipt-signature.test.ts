import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { receiptMessage, signReceipt } from "./receipt-signature";

const KEY = "clave-local-de-los-tests-0123456789abcdef";

describe("firma de comprobantes (Sprint 10 · S8)", () => {
  it("el mensaje tiene el mismo formato que arma la base (concat_ws con |)", () => {
    expect(receiptMessage({ kind: "transfer", transferId: "t1", path: "a/b/c.webp", sha256: "ABC", mime: "image/webp", size: 120 }))
      .toBe("transfer|t1|a/b/c.webp|abc|image/webp|120");
    expect(receiptMessage({ kind: "cash", tenantId: "x", path: "x/receipts/2026/y.pdf", mime: "application/pdf", size: 5 }))
      .toBe("cash|x|x/receipts/2026/y.pdf|application/pdf|5");
  });

  it("HMAC-SHA256 en hex con la clave; sin clave (o corta) no firma", () => {
    const m = "transfer|t1|p|abc|image/webp|1";
    expect(signReceipt(m, KEY)).toBe(createHmac("sha256", KEY).update(m).digest("hex"));
    expect(signReceipt(m, undefined)).toBeNull();
    expect(signReceipt(m, "corta")).toBeNull();
  });

  it("cambiar cualquier parte cambia la firma", () => {
    const a = signReceipt(receiptMessage({ kind: "transfer", transferId: "t1", path: "p", sha256: "aa", mime: "image/webp", size: 1 }), KEY);
    const b = signReceipt(receiptMessage({ kind: "transfer", transferId: "t1", path: "p", sha256: "ab", mime: "image/webp", size: 1 }), KEY);
    expect(a).not.toBe(b);
  });
});
