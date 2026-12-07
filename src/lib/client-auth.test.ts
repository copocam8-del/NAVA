import { describe, expect, it } from "vitest";
import { clientIpFrom, isPrivateIp, LIMITS, throttleKey, waitMessage } from "./auth-throttle-rules";
import { clientSignUpSchema } from "./validation";

const h = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });
const ok = { full_name: "Sofía Pérez", email: " Sofia@Mail.COM ", phone: "11 5555-0000", password: "una-frase-larga" };

describe("registro de clientas con email", () => {
  it("normaliza el email y exige nombre, WhatsApp y contraseña de 10 a 72", () => {
    const r = clientSignUpSchema.safeParse(ok);
    expect(r.success && r.data.email).toBe("sofia@mail.com");
    expect(clientSignUpSchema.safeParse({ ...ok, phone: "" }).success).toBe(false);
    expect(clientSignUpSchema.safeParse({ ...ok, phone: "llamame" }).success).toBe(false);
    expect(clientSignUpSchema.safeParse({ ...ok, password: "corta" }).success).toBe(false);
    expect(clientSignUpSchema.safeParse({ ...ok, password: "ñ".repeat(40) }).success).toBe(false); // 80 bytes
    expect(clientSignUpSchema.safeParse({ ...ok, full_name: "S" }).success).toBe(false);
    expect(clientSignUpSchema.safeParse({ ...ok, email: "no-es-email" }).success).toBe(false);
  });
});

describe("límite de intentos", () => {
  it("la clave no depende de mayúsculas ni espacios, y separa tipo y origen", () => {
    expect(throttleKey("login", "email", " Sofia@Mail.com")).toBe(throttleKey("login", "email", "sofia@mail.com"));
    expect(throttleKey("login", "email", "a@b.co")).not.toBe(throttleKey("signup", "email", "a@b.co"));
    expect(throttleKey("login", "email", "1.2.3.4")).not.toBe(throttleKey("login", "ip", "1.2.3.4"));
  });

  it("la IP sale del primer x-forwarded-for, y lo raro no se usa", () => {
    expect(clientIpFrom(h({ "x-forwarded-for": "190.1.2.3, 10.0.0.1" }))).toBe("190.1.2.3");
    expect(clientIpFrom(h({ "x-real-ip": "2800:810::1" }))).toBe("2800:810::1");
    expect(clientIpFrom(h({ "x-forwarded-for": "<script>" }))).toBe("desconocida");
    expect(clientIpFrom(h({}))).toBe("desconocida");
  });

  it("S6: no se puede inventar la IP con un x-forwarded-for propio", () => {
    // La persona manda "1.1.1.1"; el proxy de Render agrega su IP real a la derecha.
    expect(clientIpFrom(h({ "x-forwarded-for": "1.1.1.1, 190.1.2.3" }))).toBe("190.1.2.3");
    expect(clientIpFrom(h({ "x-forwarded-for": "1.1.1.1, 190.1.2.3, 10.0.0.5" }))).toBe("190.1.2.3");
    // Con un encabezado de confianza configurado (CLIENT_IP_HEADER), manda ese.
    expect(clientIpFrom(h({ "x-forwarded-for": "1.1.1.1, 190.1.2.3", "true-client-ip": "200.5.6.7" }), "True-Client-IP")).toBe("200.5.6.7");
    // Si el encabezado de confianza no trae una IP válida, se cae al x-forwarded-for.
    expect(clientIpFrom(h({ "x-forwarded-for": "190.1.2.3", "true-client-ip": "basura" }), "true-client-ip")).toBe("190.1.2.3");
    // Todo privado (desarrollo): la última.
    expect(clientIpFrom(h({ "x-forwarded-for": "127.0.0.1" }))).toBe("127.0.0.1");
  });

  it("isPrivateIp", () => {
    for (const ip of ["10.1.2.3", "172.16.0.1", "172.31.9.9", "192.168.1.1", "127.0.0.1", "100.64.0.1", "::1", "fd00::1", "::ffff:10.0.0.1"]) expect(isPrivateIp(ip)).toBe(true);
    for (const ip of ["190.1.2.3", "172.32.0.1", "8.8.8.8", "2800:810::1"]) expect(isPrivateIp(ip)).toBe(false);
  });

  it("límites razonables y mensaje de espera en minutos", () => {
    expect(LIMITS.login.email).toBe(5);
    expect(LIMITS.login.windowSeconds).toBe(900);
    // Sprint 10 (S1): panel 5, Cleo Admin 3 por email cada 15 min.
    expect(LIMITS.staff_login.email).toBe(5);
    expect(LIMITS.platform_login.email).toBe(3);
    expect(LIMITS.platform_login.windowSeconds).toBe(900);
    expect(waitMessage(899)).toBe("Hubo demasiados intentos. Esperá 15 minutos y probá de nuevo.");
    expect(waitMessage(30)).toBe("Hubo demasiados intentos. Esperá 1 minuto y probá de nuevo.");
  });
});
