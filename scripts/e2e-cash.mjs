// Pruebas de punta a punta del Sprint 8: la caja. Abrir, cobrar turnos (combinado, parcial,
// saldo a favor), permisos de la recepción, gastos con comprobante, anular, cerrar a ciegas
// con diferencia, cierre que no se edita, ajuste posterior, totales y CSV, y 10 cobros
// simultáneos del mismo turno.
// Requiere la app compilada (npm run build && npx next start) apuntando al Supabase de
// DESARROLLO con el seed. Uso: node scripts/e2e-cash.mjs  (E2E_PORT=… si no es el 3000)
import { done, F, FRESAS_ID, formFields, login, ok, req, submit, supabaseAs } from "./e2e-lib.mjs";

const SEMI = "31000000-0000-4000-a000-000000000001";
const SOFI = "32000000-0000-4000-a000-000000000001";
const CARO = "32000000-0000-4000-a000-000000000002";
const NOTE = "e2e sprint 8";
const CLI = "clienta09@e2e.test";
const strip = (html) => html.replace(/<!-- -->/g, "").replace(/ /g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'");
/** Centavos → como lo escribe una persona: 1250000 → "12.500", 1250050 → "12.500,50". */
const toInput = (minor) => {
  const pesos = Math.trunc(minor / 100).toLocaleString("es-AR", { useGrouping: true });
  return minor % 100 ? `${pesos},${String(minor % 100).padStart(2, "0")}` : pesos;
};
// 1x1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const owner = await supabaseAs("duena@fresasstudio.test");
const cli = await supabaseAs(CLI);
await cli.rpc("ensure_client_profile", { p_slug: "fresas" });
const cp = (await owner.from("client_profiles").select("id").eq("tenant_id", FRESAS_ID).eq("email", CLI).single()).data.id;
const charge = async (id) => (await owner.rpc("appointment_charge", { p_tenant: FRESAS_ID, p_appointment: id })).data;
const due = async (id) => Number((await charge(id)).balance.due_minor);
const status = async () => (await owner.rpc("cash_status", { p_tenant: FRESAS_ID })).data;

// Limpieza de corridas anteriores: turnos futuros de este e2e (los cancela el estudio con saldo).
{
  const { data: left } = await owner.from("appointments").select("id").eq("tenant_id", FRESAS_ID)
    .in("status", ["confirmed", "pending_payment"]).like("client_note", `${NOTE}%`).gt("starts_at", new Date().toISOString());
  for (const a of left ?? []) {
    await owner.rpc("cancel_booking", { p_appointment: a.id, p_by: "studio", p_reason: "Limpieza del e2e",
      p_refund_mode: "credit", p_refund_method: null, p_expected: "credited" });
  }
}
// La corrida arranca con la caja cerrada (si quedó una abierta, se cierra).
{
  const st = await status();
  if (st.open) {
    const counts = { cash: 0 };
    for (const e of st.expected ?? []) counts[e.method] = Math.max(0, Number(e.expected_minor));
    const { error } = await owner.rpc("close_cash_session", { p_tenant: FRESAS_ID, p_counts: counts, p_withdrawn: 0, p_note: "Cierre automático del e2e" });
    if (error) throw new Error(`No pude cerrar la caja: ${error.message}`);
  }
}

/** Turno manual confirmado (seña cobrada en efectivo) en un horario libre. */
async function manual(daysAhead, pro = SOFI) {
  const base = new Date(Date.now() + daysAhead * 86_400_000);
  base.setUTCMinutes(0, 0, 0);
  for (let i = 0; i < 60; i++) {
    const at = new Date(base.getTime() + i * 90 * 60_000);
    const { data, error } = await owner.rpc("create_manual_booking", {
      p_tenant: FRESAS_ID, p_client_profile: cp, p_new_client_name: null, p_new_client_phone: null,
      p_service: SEMI, p_professional: pro, p_starts_at: at.toISOString(), p_force_outside_hours: true,
      p_paid_offline_method: "cash", p_note: NOTE,
    });
    if (!error) return data[0].appointment_id;
    if (!/horario|ocupar|disponible/i.test(error.message)) throw new Error(`turno manual: ${error.message}`);
  }
  throw new Error("No encontré un horario libre");
}

const staff = await login(F, "duena@fresasstudio.test");
const recep = await login(F, "recepcionista@fresasstudio.test");
const pro = await login(F, "profesional@fresasstudio.test");

// ---------------------------------------------------------------------
// 1) La recepción abre la caja
// ---------------------------------------------------------------------
let r = await req(F, "/admin/caja", { cookies: recep });
ok(r.status === 200 && strip(r.html).includes("Abrir la caja"), "recepción: la caja ofrece «Abrir la caja»");
const suggested = (await status()).suggested_opening_minor;
r = await submit(F, "/admin/caja", "Abrir la caja", { opening: toInput(suggested) || "0" }, recep);
ok(r.status === 303 && (await status()).open !== null, "recepción: abre la caja con lo que quedó en el último cierre");
const sid = (await status()).open.id;

// Turnos de prueba (la seña cobrada en efectivo entra en la caja abierta)
const days = 200 + (Math.floor(Date.now() / 60_000) % 120);
const [t1, t2, t3, t4] = [await manual(days), await manual(days + 1), await manual(days + 2), await manual(days + 3, CARO)];
const D = await due(t1);
ok(D > 100000 && (await owner.from("cash_movements").select("id").eq("appointment_id", t1).eq("kind", "deposit_in_studio")).data.length === 1,
  "turno manual con seña cobrada: la seña quedó en la caja");

// ---------------------------------------------------------------------
// 2) Cobro combinado, parcial y con saldo a favor
// ---------------------------------------------------------------------
r = await req(F, `/admin/caja/cobrar/${t1}?next=/admin/turnos/${t1}`, { cookies: recep });
ok(r.status === 200 && strip(r.html).includes("Saldo a cobrar") && strip(r.html).includes("se descuenta una sola vez"), "cobrar: muestra el saldo (la seña ya descontada)");
r = await submit(F, `/admin/caja/cobrar/${t1}?next=/admin/turnos/${t1}`, "Saldo a cobrar",
  { method_0: "cash", amount_0: toInput(D - 50000), method_1: "transfer", amount_1: toInput(50000) }, recep);
ok(r.status === 303 && (r.location ?? "").includes(`/admin/turnos/${t1}`) && (r.location ?? "").includes("cobrado=1"), "cobro en efectivo y transferencia: vuelve al turno");
ok((await due(t1)) === 0 && (await charge(t1)).movements.filter((m) => m.kind === "appointment_payment").length === 2,
  "saldo cero y un movimiento por medio");
r = await req(F, `/admin/turnos/${t1}?cobrado=1`, { cookies: recep });
ok(strip(r.html).includes("el cobro quedó registrado") && strip(r.html).includes("Cobrado"), "detalle del turno: cobrado");

r = await submit(F, `/admin/caja/cobrar/${t2}?next=/admin/turnos/${t2}`, "Saldo a cobrar", { method_0: "debit_card", amount_0: toInput(100000) }, recep);
ok(r.status === 303 && (await due(t2)) === D - 100000, "cobro parcial con débito: queda debiendo");
r = await req(F, `/admin/turnos/${t2}`, { cookies: recep });
ok(strip(r.html).includes(`Debe $ ${toInput(D - 100000)}`), "detalle del turno: «Debe $ …»");
const t2Day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date((await charge(t2)).appointment.starts_at));
r = await req(F, `/admin/agenda?dia=${t2Day}`, { cookies: recep });
ok(strip(r.html).includes("Debe $") && r.html.includes(`/admin/caja/cobrar/${t2}`), "agenda: «Debe» y «Cobrar» en el turno");
r = await submit(F, `/admin/caja/cobrar/${t2}`, "Saldo a cobrar", { method_0: "mercadopago_studio", amount_0: toInput(D - 100000) }, recep);
ok(r.status === 303 && (await due(t2)) === 0, "el resto con Mercado Pago en el estudio");

r = await submit(F, `/admin/caja/cobrar/${t3}`, "Saldo a cobrar",
  { method_0: "cash", amount_0: toInput(D - 100000), discount_amount: "1.000", discount_reason: "Clienta frecuente" }, recep);
ok(r.status === 200 && strip(r.html).includes("Solo la dueña o la encargada"), "la recepción no puede hacer descuentos");
r = await submit(F, `/admin/caja/cobrar/${t3}`, "Saldo a cobrar", { method_0: "cash", amount_0: toInput(D), expected_due: String(D + 1) }, recep);
ok(r.status === 200 && strip(r.html).includes("Alguien cobró este turno recién"), "si el saldo cambió, no cobra y avisa");
await owner.rpc("adjust_client_credit", { p_client: cp, p_amount_minor: 100000, p_reason: "Saldo del e2e de caja" });
const creditOf = async () => ((await owner.rpc("client_credit", { p_client: cp })).data ?? [])
  .filter((l) => new Date(l.expires_at).getTime() > Date.now()).reduce((s, l) => s + Number(l.remaining_minor), 0);
const creditBefore = await creditOf();
r = await submit(F, `/admin/caja/cobrar/${t3}`, "Saldo a cobrar",
  { method_0: "client_credit", amount_0: toInput(100000), method_1: "cash", amount_1: toInput(D - 100000), extra_amount: "", discount_amount: "" }, recep);
const creditAfter = await creditOf();
ok(r.status === 303 && (await due(t3)) === 0 && creditBefore - creditAfter === 100000,
  "cobro con saldo a favor (lo pidió la clienta) y el resto en efectivo");

// ---------------------------------------------------------------------
// 3) Permisos: la recepción cobra pero no registra gastos, no cierra ni ve totales
// ---------------------------------------------------------------------
ok((await req(F, "/admin/caja/movimiento?tipo=gasto", { cookies: recep })).status === 404, "recepción: no registra gastos");
ok((await req(F, "/admin/caja/cerrar", { cookies: recep })).status === 404, "recepción: no cierra la caja");
ok((await req(F, "/admin/caja/totales", { cookies: recep })).status === 404, "recepción: no ve los totales");
r = await req(F, "/admin/caja/movimientos?p=30", { cookies: recep });
ok(r.status === 200 && strip(r.html).includes("Todo lo que entró y salió: hoy"), "recepción: en movimientos ve solo hoy");
ok((await req(F, "/admin/caja", { cookies: pro })).status === 404, "profesional: no ve la caja");
r = await req(F, `/admin/turnos/${t1}`, { cookies: pro });
ok(!strip(r.html).includes("Cobrado en el estudio"), "profesional: el turno no muestra montos de la caja");

// ---------------------------------------------------------------------
// 4) La dueña: gasto con comprobante, retiro y anular un cobro
// ---------------------------------------------------------------------
const cats = (await owner.from("cash_categories").select("id, kind, name").eq("tenant_id", FRESAS_ID).is("archived_at", null)).data;
const insumos = cats.find((c) => c.kind === "expense" && c.name === "Insumos").id;
const retiro = cats.find((c) => c.kind === "withdrawal" && c.name === "Retiro de la dueña").id;
const desc = `Algodón y acetona ${Date.now() % 100000}`;
r = await submit(F, "/admin/caja/movimiento?tipo=gasto", "Guardar el gasto",
  { category: insumos, method: "cash", amount: "1.500", description: desc }, staff,
  { receipt: { bytes: PNG, type: "image/png", name: "ticket.png" } });
ok(r.status === 303 && (r.location ?? "").includes("/admin/caja?ok=movimiento"), "gasto en efectivo con foto del ticket");
const g1 = (await owner.from("cash_movements").select("id, amount_minor").eq("tenant_id", FRESAS_ID).eq("description", desc).single()).data;
ok(g1?.amount_minor === -150000 && (await owner.from("cash_receipts").select("path").eq("movement_id", g1.id)).data.length === 1,
  "el gasto queda negativo y con su comprobante");
r = await req(F, `/admin/caja/comprobante/${g1.id}`, { cookies: staff });
ok(r.status === 307 && /\/storage\/v1\/object\/sign\/receipts\//.test(r.location ?? ""), "el comprobante se abre con un link firmado (bucket privado)");
ok((await req(F, `/admin/caja/comprobante/${g1.id}`, { cookies: pro })).status === 404, "la profesional no abre comprobantes");
r = await submit(F, "/admin/caja/movimiento?tipo=retiro", "Guardar el retiro", { category: retiro, method: "cash", amount: "500", description: "" }, staff);
ok(r.status === 303, "retiro de la dueña");

const cashCobro = (await charge(t1)).movements.find((m) => m.kind === "appointment_payment" && m.method === "cash");
r = await req(F, `/admin/caja/movimientos/${cashCobro.id}`, { cookies: staff });
ok(r.status === 200 && strip(r.html).includes("Anular este movimiento"), "detalle del cobro con «Anular»");
r = await submit(F, `/admin/caja/movimientos/${cashCobro.id}`, "otro igual al revés", { reason: "Cobrado al turno equivocado" }, staff);
ok(strip(r.html).includes("Movimiento anulado") && (await due(t1)) === D - 50000, "anular el cobro: el turno vuelve a deber (nada se borró)");
ok((await req(F, `/admin/caja/movimientos/${cashCobro.id}`, { cookies: recep })).status === 200
  && !strip((await req(F, `/admin/caja/movimientos/${cashCobro.id}`, { cookies: recep })).html).includes("Anular este movimiento"),
  "la recepción ve el movimiento pero no puede anular");

// ---------------------------------------------------------------------
// 5) Cierre a ciegas con un faltante; el cierre no se edita; ajuste posterior
// ---------------------------------------------------------------------
const st = await status();
ok(st.expected.every((e) => e.method !== "cash"), "lo esperado se ve para los otros medios, nunca el efectivo antes de contar");
const sess = (await owner.from("cash_sessions").select("opening_cash_minor").eq("id", sid).single()).data;
const cashMovs = (await owner.from("cash_movements").select("amount_minor, kind").eq("session_id", sid).eq("method", "cash")).data;
const expectedCash = Number(sess.opening_cash_minor) + cashMovs.filter((m) => m.kind !== "cash_difference").reduce((s, m) => s + Number(m.amount_minor), 0);
const counts = { count_cash: toInput(Math.max(expectedCash - 10000, 0)) || "0" };
for (const e of st.expected) counts[`count_${e.method}`] = toInput(Math.max(Number(e.expected_minor), 0)) || "0";
r = await submit(F, "/admin/caja/cerrar", "Cerrar la caja", { ...counts, withdrawn: "0", note: "" }, staff);
ok(r.status === 200 && strip(r.html).includes("Hay una diferencia: escribí el motivo"), "cierre con diferencia: pide el motivo (sin decir cuánto)");
r = await submit(F, "/admin/caja/cerrar", "Cerrar la caja", { ...counts, withdrawn: "0", note: "Faltó una moneda" }, staff);
ok(r.status === 303 && (r.location ?? "").includes(`/admin/caja/cierres/${sid}`), "cierra y muestra el cierre");
r = await req(F, `/admin/caja/cierres/${sid}`, { cookies: staff });
ok(strip(r.html).includes("Faltan $ 100") && strip(r.html).includes("(a ciegas)") && strip(r.html).includes("Faltó una moneda"),
  "el cierre muestra esperado, contado y la diferencia del efectivo");
const { error: editErr } = await owner.from("cash_sessions").update({ closing_note: "cambiado" }).eq("id", sid);
ok(Boolean(editErr), "el cierre no se puede editar");

r = await req(F, "/admin/caja", { cookies: recep });
ok(strip(r.html).includes("abrir la caja de nuevo"), "después de cerrar se puede volver a abrir el mismo día");
r = await submit(F, "/admin/caja", "Abrir la caja", { opening: toInput((await status()).suggested_opening_minor) || "0" }, recep);
ok(r.status === 303 && (await status()).open?.id !== sid, "la recepción vuelve a abrir la caja");
r = await submit(F, `/admin/caja/cierres/${sid}`, "Registrar el ajuste", { method: "cash", direction: "in", amount: "100", reason: "Apareció la moneda" }, staff);
ok(strip(r.html).includes("Ajuste registrado"), "ajuste del cierre anterior (entra en la caja de hoy)");
r = await req(F, `/admin/caja/cierres/${sid}`, { cookies: staff });
ok(strip(r.html).includes("Apareció la moneda") && strip(r.html).includes("Faltan $ 100"), "el cierre queda igual y muestra el ajuste posterior");

// ---------------------------------------------------------------------
// 6) Totales y CSV (coinciden con el libro)
// ---------------------------------------------------------------------
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
const { data: sum } = await owner.rpc("cash_summary", { p_tenant: FRESAS_ID, p_from: today, p_to: today });
const { data: rows } = await owner.from("cash_movements").select("amount_minor, method").eq("tenant_id", FRESAS_ID).eq("local_date", today);
const inLedger = rows.filter((m) => m.method !== "client_credit" && Number(m.amount_minor) > 0).reduce((s, m) => s + Number(m.amount_minor), 0);
ok(Number(sum.in_minor) === inLedger, "totales: lo que entró coincide con el libro");
r = await req(F, "/admin/caja/totales?p=hoy", { cookies: staff });
ok(r.status === 200 && strip(r.html).includes("Resultado") && strip(r.html).includes("Por medio de pago"), "pantalla de totales");
r = await req(F, "/admin/caja/movimientos/csv?p=hoy", { cookies: staff });
ok(r.status === 200 && r.html.startsWith("﻿Fecha;Día;Tipo") && r.html.includes(desc), "CSV de movimientos (con BOM, separador ; y el gasto)");
r = await req(F, "/admin/caja/totales/csv?p=hoy", { cookies: staff });
ok(r.status === 200 && r.html.includes("Total;"), "CSV de totales por día");
ok((await req(F, "/admin/caja/movimientos/csv?p=hoy", { cookies: recep })).status === 404, "la recepción no exporta");

// ---------------------------------------------------------------------
// 7) 10 cobros simultáneos del mismo turno: uno solo
// ---------------------------------------------------------------------
const D4 = await due(t4);
const page = await req(F, `/admin/caja/cobrar/${t4}`, { cookies: recep });
const forms = Array.from({ length: 10 }, () => {
  const fd = formFields(page.html, "Saldo a cobrar");
  fd.set("method_0", "cash"); fd.set("amount_0", toInput(D4));
  return fd;
});
const results = await Promise.all(forms.map((fd) => req(F, `/admin/caja/cobrar/${t4}`, { method: "POST", body: fd, cookies: recep })));
const wins = results.filter((x) => x.status === 303).length;
ok(wins === 1, `10 cobros a la vez del mismo turno: uno solo (${wins})`);
const t4Total = (await charge(t4)).movements.filter((m) => m.kind === "appointment_payment").reduce((s, m) => s + Number(m.amount_minor), 0);
ok(t4Total === D4 && (await due(t4)) === 0, "el libro tiene un solo cobro");

done();
