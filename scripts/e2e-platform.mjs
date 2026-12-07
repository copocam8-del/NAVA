// Sprint 11: NAVA Admin y asistente de configuración, de punta a punta.
// Requiere `npm run build && npx next start -p 3000` contra el Supabase de DESARROLLO (seed y
// `node scripts/e2e-mfa-setup.mjs`). Uso: node scripts/e2e-platform.mjs
import { completeMfa, done, F, FRESAS_ID, formFields, login, ok, PASS, req, submit, supabaseAs } from "./e2e-lib.mjs";

const ROOT_PORT = process.env.E2E_ROOT_PORT ?? "3000";
const A = `admin.localhost:${ROOT_PORT}`;
// Los <!-- --> que React pone entre textos se sacan sin dejar espacio.
const strip = (h) => h.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const tag = Date.now().toString(36);

// NAVA Admin con el código de dos pasos
const lp = await req(A, "/login");
const lf = formFields(lp.html, 'name="email"'); lf.append("email", "admin@cleo.test"); lf.append("password", PASS);
const lr = await req(A, "/login", { method: "POST", body: lf });
const admin = await completeMfa(A, Object.fromEntries(Object.entries(lr.set).filter(([k, v]) => k.startsWith("sb-") && v)), "admin@cleo.test", "/dos-pasos");
const sbAdmin = await supabaseAs("admin@cleo.test");

let r = await req(A, "/", { cookies: admin });
ok(r.status === 200 && strip(r.html).includes("Barberías operando") && strip(r.html).includes("Abonos cobrados este mes")
   && strip(r.html).includes("Turnos por día") && strip(r.html).includes("Señas y ventas de la tienda") && strip(r.html).includes("Actividad en vivo")
   && strip(r.html).includes("Barberías con más uso") && strip(r.html).includes("Ingresos por abonos") && strip(r.html).includes("Altas y bajas"),
   "tablero: tarjetas, gráficos, calendario, actividad y ranking");
ok(r.html.includes("<svg") && r.html.includes("Ver como tabla"), "tablero: gráficos con su tabla accesible");
ok(!/>Personas</.test(r.html) && r.html.includes(">Uso<") && r.html.includes(">Salud<"), "menú: sin «Personas», con «Uso» y «Salud»");
r = await req(A, "/?dias=7", { cookies: admin });
ok(strip(r.html).includes("Turnos, últimos 7 días"), "tablero: filtro de 7 días");
r = await req(A, "/?dias=30&estudio=lavalle", { cookies: admin });
ok(strip(r.html).includes("Turnos por día · Barbería Lavalle"), "tablero: filtro por barbería");
r = await req(A, "/personas", { cookies: admin });
ok(r.status === 404, `«Personas» ya no existe (HTTP ${r.status})`);
r = await req(A, "/estudios", { cookies: admin });
ok(r.status === 200 && strip(r.html).includes("Barbería Lavalle") && strip(r.html).includes("Clientes nuevos"), "barberías: la lista con números del mes");
ok(!r.html.includes("@e2e.test"), "barberías: sin datos de clientes");

// El dueño de una barbería no entra a NAVA Admin
const owner = await login(F, "dueno@barberialavalle.test");
const adminErrors = async () => ((await sbAdmin.rpc("admin_health")).data?.errors ?? [])
  .filter((e) => e.what.includes("Solo NAVA Admin")).reduce((n, e) => n + e.count_7d, 0);
const errorsBefore = await adminErrors();
r = await req(A, "/estudios", { cookies: owner });
ok(r.status === 404 || r.status === 307, `un dueño no entra a NAVA Admin (HTTP ${r.status})`);
r = await req(A, "/", { cookies: owner });
ok(r.status === 404 || r.status === 307, `un dueño tampoco ve el tablero (HTTP ${r.status})`);
ok((await adminErrors()) === errorsBefore, "intentar entrar sin permiso no deja errores en «Salud» (no se piden los datos)");

// Alta de barbería con invitación
const slug = `e2e-${tag}`;
r = await submit(A, "/estudios/nuevo", 'name="owner_email"',
  { name: `Barbería E2E ${tag}`, slug, owner_email: `duena-${tag}@nuevo.test`, owner_phone: "+54 9 11 5555-0000", plan: "inicial", trial_days: "14" }, admin);
ok(r.html.includes(`${slug}.localhost:${ROOT_PORT}/admin/invitacion?token=`) && strip(r.html).includes("Mandar por WhatsApp"),
  "alta: muestra el link de invitación del dueño (copiar o WhatsApp)");
const studios = (await sbAdmin.rpc("admin_overview")).data ?? [];
const nuevo = studios.find((s) => s.slug === slug);
ok(nuevo?.status === "trial" && nuevo?.plan_key === "inicial", "alta: la barbería nueva queda en prueba con su plan");
const inviteToken = /invitacion\?token=([0-9a-f]{64})/.exec(r.html)?.[1];
r = await req(`${slug}.localhost:${ROOT_PORT}`, `/admin/invitacion?token=${inviteToken}`);
ok(r.status === 200 && strip(r.html).includes("Crear cuenta"), "el link de invitación abre la pantalla para crear la cuenta del dueño");

// Detalle: equipo, uso, medios de pago, alertas; plan y abono
r = await req(A, `/estudios/${FRESAS_ID}`, { cookies: admin });
ok(r.status === 200 && strip(r.html).includes("Equipo") && strip(r.html).includes("Uso del plan") && strip(r.html).includes("Medios de pago"),
  "detalle: equipo, uso del plan y medios de pago");
ok(r.html.includes("dueno@barberialavalle.test") && !r.html.includes("@e2e.test"), "detalle: el equipo sí, los clientes no");
r = await submit(A, `/estudios/${nuevo.id}`, 'name="m_tienda"', { plan: "inicial", m_tienda: "on", m_caja: "", trial_until: "" }, admin);
ok(strip(r.html).includes("Plan guardado"), "plan: se prende la tienda aparte del plan");
const today = new Date().toISOString().slice(0, 10);
const in5 = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
r = await submit(A, `/estudios/${nuevo.id}`, 'name="covers_until"', { paid_on: today, amount: "25000", method: "transferencia", covers_until: in5, note: "e2e" }, admin);
ok(strip(r.html).includes("Abono cargado"), "abono cargado");
r = await req(A, "/abonos", { cookies: admin });
ok(strip(r.html).includes("Por vencer") && strip(r.html).includes(`Barbería E2E ${tag}`), "abonos: aparece como «por vencer»");

// Suspender Lavalle: el equipo ve el aviso y no opera; el sitio no se ve. Siempre se reactiva.
try {
  r = await submit(A, `/estudios/${FRESAS_ID}`, 'name="mode"', { mode: "suspend", reason: "Prueba e2e: abono vencido" }, admin);
  ok(strip(r.html).includes("Barbería suspendida"), "suspender con motivo");
  r = await req(F, "/admin", { cookies: owner });
  ok(r.status === 200 && strip(r.html).includes("La barbería está suspendido") && strip(r.html).includes("Prueba e2e: abono vencido"),
    "suspendido: el dueño entra y ve el aviso con el motivo");
  const sbOwner = await supabaseAs("dueno@barberialavalle.test");
  const { data: upd } = await sbOwner.from("services").update({ name: "No" }).eq("tenant_id", FRESAS_ID).select("id");
  ok((upd ?? []).length === 0, "suspendido: no puede modificar nada");
  r = await req(F, "/");
  ok(r.status === 404, `suspendido: el sitio público no se muestra (HTTP ${r.status})`);
  r = await req(F, "/admin/login");
  ok(r.status === 200 || r.status === 307, "suspendido: el login del panel sigue andando");
} finally {
  await sbAdmin.rpc("admin_reactivate_studio", { p_tenant: FRESAS_ID, p_reason: "Fin de la prueba e2e" });
  await sbAdmin.rpc("admin_set_tenant_status", { p_tenant: FRESAS_ID, p_status: "active" });
}
r = await req(F, "/");
ok(r.status === 200, "reactivado: el sitio vuelve");

// Actividad en vivo: un turno nuevo aparece con la barbería y el tipo, sin datos del cliente
{
  const sbOwnerA = await supabaseAs("dueno@barberialavalle.test");
  const cp = (await sbOwnerA.from("client_profiles").select("id, full_name").eq("email", "clienta07@e2e.test").maybeSingle()).data;
  let created = null;
  for (let i = 0; i < 30 && !created; i++) {
    const at = new Date(Date.now() + (24 * 50 + i * 7 + Math.floor(Math.random() * 100)) * 3_600_000); at.setUTCMinutes(0, 0, 0);
    const { data, error } = await sbOwnerA.rpc("create_manual_booking", {
      p_tenant: FRESAS_ID, p_client_profile: cp.id, p_new_client_name: null, p_new_client_phone: null,
      p_service: "31000000-0000-4000-a000-000000000001", p_professional: "32000000-0000-4000-a000-000000000002",
      p_starts_at: at.toISOString(), p_force_outside_hours: true, p_paid_offline_method: null, p_note: "e2e tablero",
    });
    if (!error) created = data[0];
  }
  r = await req(A, "/", { cookies: admin });
  ok(strip(r.html).includes("Barbería Lavalle: turno cargado por la barbería"), "actividad: «Barbería Lavalle: turno cargado por la barbería»");
  ok(!r.html.includes("clienta07") && !r.html.includes(cp.full_name) && !r.html.includes("@e2e.test"), "actividad: sin el nombre ni el email del cliente");
  if (created) {
    // Limpieza: lo cancela la barbería desde el panel (con saldo a favor para el cliente de prueba).
    const c = await submit(F, `/admin/turnos/${created.appointment_id}`, 'name="expected_client"', { by: "studio", reason: "e2e tablero", refund_mode: "credit" }, owner);
    ok(c.status === 303, "limpieza: la barbería cancela el turno de prueba");
  }
}

// Uso y Salud
r = await req(A, "/uso", { cookies: admin });
ok(r.status === 200 && strip(r.html).includes("Primeros pasos") && strip(r.html).includes("Ranking por uso") && strip(r.html).includes("Con poco uso"),
  "uso: embudo, barberías en riesgo y ranking");
{
  const env = (await import("./e2e-lib.mjs")).envLocal();
  const port = process.env.E2E_PORT ?? 3000;
  const post = (path, body) => fetch(`http://localhost:${port}${path}`, { method: "POST", headers: { host: `localhost:${ROOT_PORT}`, authorization: `Bearer ${env.CRON_SECRET}`, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  ok((await post("/api/interno/latido")).status === 200, "latido: la app lo registra");
  ok((await fetch(`http://localhost:${port}/api/interno/latido`, { method: "POST" })).status === 401, "latido: sin la clave de las tareas, 401");
  ok((await post("/api/interno/backup", { ok: true, step: "success", run_url: "https://github.com/copocam8-del/CleoSuite/actions/runs/1" })).status === 200,
    "backup: la app registra el aviso del workflow");
}
r = await req(A, "/salud", { cookies: admin });
ok(r.status === 200 && strip(r.html).includes("Andando") && strip(r.html).includes("Salió bien") && strip(r.html).includes("Errores recientes"),
  "salud: latido, último backup y errores");

// El reinicio de los dos pasos sigue en el equipo del detalle de la barbería
r = await req(A, `/estudios/${FRESAS_ID}`, { cookies: admin });
ok(r.html.includes("Reiniciar los dos pasos"), "detalle: «Reiniciar los dos pasos» en el equipo de la barbería");
r = await req(A, "/registro", { cookies: admin });
ok(strip(r.html).includes("Suspendió la barbería") && strip(r.html).includes("Cargó un abono") && strip(r.html).includes("Miró el detalle"),
  "registro: queda todo lo que hizo NAVA Admin");

// Asistente del dueño
await (await supabaseAs("dueno@barberialavalle.test")).rpc("set_setup_done", { p_tenant: FRESAS_ID, p_done: false });
r = await req(F, "/admin", { cookies: owner });
ok(strip(r.html).includes("Terminá de configurar tu barbería") && r.html.includes("Primeros pasos"), "asistente: aviso en el inicio y en el menú");
r = await req(F, "/admin/bienvenida", { cookies: owner });
ok(r.status === 200 && strip(r.html).includes("Servicios") && strip(r.html).includes("Cómo cobrar la seña") && strip(r.html).includes("pasos hechos"),
  "asistente: los 6 pasos con su avance");
r = await req(F, "/admin/estudio", { cookies: owner });
ok(r.status === 200 && strip(r.html).includes("Tu plan: Inicial"), "datos de la barbería: muestra el plan y su uso");
r = await submit(F, "/admin/bienvenida", "Ya está, no mostrar más", { done: "1" }, owner);
r = await req(F, "/admin", { cookies: owner });
ok(!strip(r.html).includes("Terminá de configurar tu barbería"), "asistente: «no mostrar más» lo saca");

// La barbería de prueba queda suspendido para no ensuciar la lista
await sbAdmin.rpc("admin_suspend_studio", { p_tenant: nuevo.id, p_reason: "Barbería de prueba de los e2e" });
done();
