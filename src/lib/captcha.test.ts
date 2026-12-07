import { describe, expect, it } from "vitest";
import { CAPTCHA_MISSING, captchaOptions, captchaToken } from "./captcha";

const fd = (token?: string) => { const f = new FormData(); if (token !== undefined) f.set("captcha_token", token); return f; };

describe("captcha (Sprint 10 · §4)", () => {
  it("sin clave del sitio, el captcha está apagado y no se exige token", () => {
    expect(captchaOptions(fd(), {})).toEqual({ ok: true, options: {} });
  });
  it("con clave del sitio, falta el token → mensaje claro", () => {
    expect(captchaOptions(fd(), { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA" })).toEqual({ ok: false, error: CAPTCHA_MISSING });
  });
  it("con token, va a Supabase como captchaToken", () => {
    expect(captchaOptions(fd("tok"), { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "x" })).toEqual({ ok: true, options: { captchaToken: "tok" } });
  });
  it("tokens vacíos o gigantes no cuentan", () => {
    expect(captchaToken(fd(""))).toBeUndefined();
    expect(captchaToken(fd("a".repeat(5000)))).toBeUndefined();
  });
});
