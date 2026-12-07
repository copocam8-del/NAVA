import { describe, expect, it } from "vitest";
import { type BookingEmailJob, renderEmail as render, studioUrl, type WaitlistEmailJob, type WinbackEmailJob } from "./templates";

// formatMoney usa espacio duro entre "$" y el número: en los tests se compara con espacio común.
const renderEmail = (...a: Parameters<typeof render>) => { const e = render(...a); return { ...e, text: e.text.replace(/\u00a0/g, " ") }; };

const job: BookingEmailJob = {
  id: "e1", kind: "booking_confirmed", to: "sofi@example.com", client_name: "Sofía Pérez", code: "ABC234",
  starts_at: "2026-11-20T17:00:00Z", ends_at: "2026-11-20T18:00:00Z",
  service: "Esmaltado semipermanente", professional: "Sofi",
  price_minor: 1500000, price_is_from: false, currency: "ARS", deposit_minor: 750000, deposit_status: "paid",
  credit_applied_minor: 0, cancellation_window_hours: 24,
  studio: { name: "Barbería Lavalle", slug: "lavalle", timezone: "America/Argentina/Buenos_Aires",
    contact: { address: "Av. Siempreviva 742", whatsapp: "+54 9 11 5555-0000", email: "hola@lavalle.test" } },
};
const now = new Date("2026-11-18T12:00:00Z");

describe("emails automáticos (Sprint 10 · §10)", () => {
  it("confirmación: servicio, barbero, fecha y hora de la barbería, dirección, seña, saldo y link", () => {
    const e = renderEmail(job, "cleosuite.com.ar", now);
    expect(e.subject).toBe("Turno confirmado en Barbería Lavalle");
    expect(e.text).toContain("Hola Sofía, tu turno en Barbería Lavalle está confirmado.");
    expect(e.text).toContain("Esmaltado semipermanente");
    expect(e.text).toContain("viernes 20 de noviembre, 14:00");
    expect(e.text).toContain("Av. Siempreviva 742");
    expect(e.text).toContain("$ 7.500 pagada");
    expect(e.text).toContain("Saldo en la barbería: $ 7.500");
    expect(e.text).toContain("https://lavalle.cleosuite.com.ar/reserva/ABC234");
    expect(e.text).toContain("cancelá o reprogramá antes del jueves 19 de noviembre, 14:00");
    expect(e.replyTo).toBe("hola@lavalle.test");
    expect(e.html).toContain('href="https://lavalle.cleosuite.com.ar/reserva/ABC234"');
  });

  it("recargo: incluido en el precio, o a pagar en la barbería si lo sumó un cambio de horario", () => {
    const incl = renderEmail({ ...job, price_minor: 1800000, surcharge_minor: 300000, surcharge_label: "Sábados de 9:00 a 13:00" }, "cleosuite.com.ar", now);
    expect(incl.text).toContain("Recargo: $ 3.000 (Sábados de 9:00 a 13:00), incluido en el precio");
    const due = renderEmail({ ...job, price_minor: 1800000, surcharge_minor: 300000, surcharge_due_in_studio_minor: 300000,
      surcharge_label: "Sábados de 9:00 a 13:00" }, "cleosuite.com.ar", now);
    expect(due.text).toContain("Recargo: $ 3.000 (Sábados de 9:00 a 13:00), se abona en la barbería");
    expect(due.text).toContain("Saldo en la barbería: $ 10.500");
    expect(renderEmail(job, "cleosuite.com.ar", now).text).not.toContain("Recargo");
  });

  it("recordatorio: asunto y saludo propios", () => {
    const e = renderEmail({ ...job, kind: "booking_reminder" }, "cleosuite.com.ar", new Date("2026-11-19T17:00:00Z"));
    expect(e.subject).toBe("Mañana: tu turno en Barbería Lavalle");
    expect(e.text).toContain("te recordamos tu turno");
    expect(e.text).toContain("Ya pasó el plazo para cancelar conservando la seña");
  });

  it("escapa todo lo que viene de la base", () => {
    const e = renderEmail({ ...job, client_name: "<script>alert(1)</script>", service: '"><img src=x onerror=alert(1)>',
      studio: { ...job.studio, name: "Lavalle & <b>Co</b>" } }, "cleosuite.com.ar", now);
    expect(e.html).not.toContain("<script>alert(1)</script>");
    expect(e.html).not.toContain("<img src=x");
    expect(e.html).toContain("Lavalle &amp; &lt;b&gt;Co&lt;/b&gt;");
  });

  it("sin seña pagada ni datos de contacto", () => {
    const e = renderEmail({ ...job, deposit_status: "pending", studio: { ...job.studio, contact: null } }, "cleosuite.com.ar", now);
    expect(e.text).toContain("Seña: —");
    expect(e.text).toContain("Saldo en la barbería: $ 15.000");
    expect(e.replyTo).toBeNull();
    expect(e.text).not.toContain("Dónde");
  });

  it("turno sin seña: lo dice y no habla de perder la seña", () => {
    const e = renderEmail({ ...job, deposit_minor: 0, deposit_status: "not_required" }, "cleosuite.com.ar", now);
    expect(e.text).toContain("Seña: No pide seña");
    expect(e.text).toContain("Saldo en la barbería: $ 15.000");
    expect(e.text).toContain("sin costo");
    expect(e.text).not.toContain("se pierde");
  });

  it("link de la barbería según el dominio (local: http)", () => {
    expect(studioUrl("lavalle", "localhost:3000", "/x")).toBe("http://lavalle.localhost:3000/x");
    expect(studioUrl("lavalle", "cleosuite.com.ar")).toBe("https://lavalle.cleosuite.com.ar");
  });
});

describe("«Te extrañamos»", () => {
  const wb: WinbackEmailJob = {
    id: "w1", kind: "winback", to: "ana@example.com", client_name: "Ana <b>Gómez</b>",
    unsubscribe_token: "0f8e6a52-2b7c-4d3e-9a1f-1234567890ab",
    studio: { name: "Barbería Lavalle", slug: "lavalle", timezone: "America/Argentina/Buenos_Aires",
      contact: { whatsapp: "+54 9 11 5555-0000", email: "hola@lavalle.test" } },
  };

  it("en español, con el nombre de la barbería y el botón para reservar", () => {
    const e = renderEmail(wb, "cleosuite.com.ar");
    expect(e.subject).toBe("Te extrañamos en Barbería Lavalle");
    expect(e.text).toContain("Hola Ana, hace un tiempo que no te vemos por Barbería Lavalle");
    expect(e.text).toContain("Reservar un turno: https://lavalle.cleosuite.com.ar/reservar");
    expect(e.html).toContain('href="https://lavalle.cleosuite.com.ar/reservar"');
    expect(e.html).toContain("Reservar un turno");
    expect(e.replyTo).toBe("hola@lavalle.test");
  });

  it("con el link de baja (también en List-Unsubscribe), que lleva a la pantalla con botón", () => {
    const e = renderEmail(wb, "cleosuite.com.ar");
    const url = "https://lavalle.cleosuite.com.ar/emails/baja?t=0f8e6a52-2b7c-4d3e-9a1f-1234567890ab";
    expect(e.text).toContain(url);
    expect(e.html).toContain(`href="${url}"`);
    expect(e.headers).toEqual({ "List-Unsubscribe": `<${url}>` });
  });

  it("escapa lo que viene de la base", () => {
    const e = renderEmail({ ...wb, studio: { ...wb.studio, name: "Lavalle <script>" } }, "cleosuite.com.ar");
    expect(e.html).not.toContain("<script>");
    expect(e.html).toContain("Lavalle &lt;script&gt;");
  });

  it("los emails de turnos no llevan List-Unsubscribe", () => {
    expect(renderEmail(job, "cleosuite.com.ar", now).headers).toBeUndefined();
  });
});

describe("lista de espera: se liberó un horario", () => {
  const wl: WaitlistEmailJob = {
    id: "l1", kind: "waitlist", to: "ana@example.com", client_name: "Ana Gómez", day: "2026-12-07",
    service_id: "31000000-0000-4000-a000-000000000001", service: "Esmaltado <semi>", professional_id: "32000000-0000-4000-a000-000000000001",
    professional: "Sofi", studio: { name: "Barbería Lavalle", slug: "lavalle", timezone: "America/Argentina/Buenos_Aires", contact: null },
  };
  it("en español, con el día, el servicio y el botón para reservar ese día", () => {
    const e = renderEmail(wl, "cleosuite.com.ar");
    expect(e.subject).toBe("Se liberó un horario en Barbería Lavalle");
    expect(e.text).toContain("Hola Ana, se liberó un horario para Esmaltado <semi> con Sofi el lunes 7 de diciembre.");
    expect(e.text).toContain("la primera que reserva");
    const url = "https://lavalle.cleosuite.com.ar/reservar/31000000-0000-4000-a000-000000000001?p=32000000-0000-4000-a000-000000000001&amp;dia=2026-12-07";
    expect(e.html).toContain(`href="${url}"`);
    expect(e.html).toContain("Esmaltado &lt;semi&gt;");
    expect(e.text).toContain("https://lavalle.cleosuite.com.ar/mis-turnos");
  });
  it("con «cualquiera»: el link no fija barbero", () => {
    const e = renderEmail({ ...wl, professional_id: null, professional: null }, "cleosuite.com.ar");
    expect(e.text).toContain("p=any&dia=2026-12-07");
    expect(e.text).not.toContain(" con ");
  });
});
