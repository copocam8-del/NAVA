// Sprint 10 · §10: emails automáticos de punta a punta con Resend simulado (localhost:4020).
// Requiere la app con RESEND_API_KEY, EMAIL_FROM, RESEND_API_BASE_URL=http://localhost:4020 y
// CRON_SECRET (los trae .env.local de desarrollo).
// Uso: node scripts/e2e-emails.mjs
import { done, envLocal, F, FRESAS_ID, login, ok, submit, supabaseAs } from "./e2e-lib.mjs";
import { startFakeResend } from "./fake-resend.mjs";

const env = envLocal();
if (!env.RESEND_API_KEY || !env.CRON_SECRET || !/localhost:4020/.test(env.RESEND_API_BASE_URL ?? "")) {
  console.log("SALTEADO: faltan RESEND_API_KEY, CRON_SECRET o RESEND_API_BASE_URL=http://localhost:4020 en .env.local");
  process.exit(0);
}
const fake = await startFakeResend();
const SEMI = "31000000-0000-4000-a000-000000000001";
const CARO = "32000000-0000-4000-a000-000000000002";
const CLIENT = "cliente07@e2e.test";
const ROOT = `localhost:${process.env.E2E_ROOT_PORT ?? "3000"}`;
const runTask = () => fetch(`http://localhost:${process.env.E2E_PORT ?? 3000}/api/interno/emails`, {
  method: "POST", headers: { host: ROOT, authorization: `Bearer ${env.CRON_SECRET}` },
}).then((r) => r.json().then((j) => ({ status: r.status, ...j })));

try {
  // Sin la clave de las tareas: 401
  const unauth = await fetch(`http://localhost:${process.env.E2E_PORT ?? 3000}/api/interno/emails`, { method: "POST" });
  ok(unauth.status === 401, "la tarea de emails pide la clave de las tareas internas");

  // Un turno confirmado (cargado por la barbería, seña cobrada) en 3 días, para un cliente con email.
  const sbClient = await supabaseAs(CLIENT);
  await sbClient.rpc("ensure_client_profile", { p_slug: "lavalle" });
  const owner = await supabaseAs("dueno@barberialavalle.test");
  const cp = (await owner.from("client_profiles").select("id, email").eq("email", CLIENT).maybeSingle()).data;
  ok(cp?.email === CLIENT, "la ficha del cliente tiene email");
  let appt = null;
  for (let i = 0; i < 60 && !appt; i++) {
    const at = new Date(Date.now() + (72 + i * 3 + Math.floor(Math.random() * 200)) * 3_600_000);
    at.setUTCMinutes(0, 0, 0);
    const { data, error } = await owner.rpc("create_manual_booking", {
      p_tenant: FRESAS_ID, p_client_profile: cp.id, p_new_client_name: null, p_new_client_phone: null,
      p_service: SEMI, p_professional: CARO, p_starts_at: at.toISOString(), p_force_outside_hours: true,
      p_paid_offline_method: "cash", p_note: "e2e emails",
    });
    if (!error) appt = data[0];
  }
  ok(Boolean(appt?.code), "turno confirmado creado");

  const { data: outbox } = await owner.from("email_outbox").select("kind, status, scheduled_for").eq("appointment_id", appt.appointment_id);
  ok(outbox?.some((o) => o.kind === "booking_confirmed") && outbox?.some((o) => o.kind === "booking_reminder"),
    "la base anota la confirmación y el recordatorio");

  // La tarea manda lo pendiente (puede haber otros de corridas anteriores: se repite hasta encontrarlo).
  let mine = null;
  for (let i = 0; i < 15 && !mine; i++) {
    const r = await runTask();
    if (i === 0) ok(r.status === 200 && r.enabled === true, "la tarea de emails responde y está activa");
    mine = fake.sent.find((m) => m.to?.[0] === CLIENT && m.text?.includes(appt.code));
    if (r.sent === 0 && r.failed === 0) break;
  }
  ok(Boolean(mine), "llega el email de turno confirmado al cliente");
  ok(mine?.subject === "Turno confirmado en Barbería Lavalle", "asunto: «Turno confirmado en Barbería Lavalle»");
  ok(mine?.text?.includes(`lavalle.${ROOT}/reserva/${appt.code}`) && mine?.html?.includes("Ver mi turno"), "trae el link «Ver mi turno»");
  ok(mine?.idempotencyKey?.startsWith("cleo-"), "va con clave de idempotencia (no se duplica si se reintenta)");
  ok(!fake.sent.some((m) => m.to?.[0] === CLIENT && m.subject?.startsWith("Mañana") && m.text?.includes(appt.code)),
    "el recordatorio no sale antes de tiempo");
  const { data: after } = await owner.from("email_outbox").select("kind, status").eq("appointment_id", appt.appointment_id);
  ok(after?.find((o) => o.kind === "booking_confirmed")?.status === "sent", "la bandeja lo marca enviado");

  // Cancelar el turno (desde el panel, como la barbería) descarta el recordatorio
  const ownerC = await login(F, "dueno@barberialavalle.test");
  await submit(F, `/admin/turnos/${appt.appointment_id}`, 'name="expected_client"', { by: "studio", reason: "e2e emails", refund_mode: "credit" }, ownerC);
  const { data: final } = await owner.from("email_outbox").select("kind, status").eq("appointment_id", appt.appointment_id);
  ok(final?.find((o) => o.kind === "booking_reminder")?.status === "skipped", "cancelado: el recordatorio se descarta");
} finally {
  fake.close();
}
done();
