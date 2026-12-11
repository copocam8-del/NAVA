// Pruebas de punta a punta del Sprint 9: pagar por transferencia. El dueño carga el alias y
// ofrece los dos medios; el cliente reserva, ve el alias y el monto, sube el comprobante y
// queda «Verificando»; la recepción ve pero no confirma; el dueño confirma y la caja anota la
// seña como transferencia; en otra reserva pide otro comprobante y después la rechaza; lo
// mismo con un pedido de la tienda (stock reservado mientras se verifica).
// Requiere la app compilada (npm run build && npx next start) apuntando al Supabase de
// DESARROLLO con el seed. Uso: node scripts/e2e-transfer.mjs  (E2E_PORT=… si no es el 3000)
import { done, F, FRESAS_ID, login, ok, req, submit, supabaseAs } from "./e2e-lib.mjs";

const SEMI = "31000000-0000-4000-a000-000000000001";
const NOTE = "e2e sprint 9";
const CLI1 = "cliente04@e2e.test";
const CLI2 = "cliente05@e2e.test";
const CBU = "2850590940090418135201";
const strip = (html) => html.replace(/<!-- -->/g, "").replace(/ /g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
// 1x1 PNG y un "comprobante" que no es imagen
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const png = (n) => ({ bytes: Buffer.concat([PNG, Buffer.from(`e2e-${n}-${Date.now()}`)]), type: "image/png", name: `comprobante-${n}.png` });
const TXT = { bytes: Buffer.from("esto no es un comprobante"), type: "image/png", name: "falso.png" };

const owner = await supabaseAs("dueno@barberialavalle.test");
const recepSb = await supabaseAs("recepcionista@barberialavalle.test");
const cli1 = await supabaseAs(CLI1);
const cli2 = await supabaseAs(CLI2);
for (const c of [cli1, cli2]) await c.rpc("ensure_client_profile", { p_slug: "lavalle" });
const methodsBefore = (await owner.rpc("get_payment_methods", { p_tenant: FRESAS_ID })).data;
const shopBefore = (await owner.from("shop_settings").select("shop_enabled").eq("tenant_id", FRESAS_ID).single()).data;

// Limpieza de corridas anteriores: transferencias abiertas de estos clientes, reservas
// esperando pago y turnos confirmados de este e2e.
async function cleanup() {
  const { data: pend } = await owner.rpc("list_transfers", { p_tenant: FRESAS_ID, p_scope: "pending" });
  for (const t of pend ?? []) {
    if (/Cliente E2E [45]$/.test(t.client_name)) {
      await owner.rpc("reject_transfer", { p_tenant: FRESAS_ID, p_transfer: t.id, p_reason: "other", p_note: "Limpieza del e2e" });
    }
  }
  for (const c of [cli1, cli2]) {
    const { data: bks } = await c.rpc("my_bookings", { p_slug: "lavalle" });
    for (const b of bks ?? []) if (b.status === "pending_payment") await c.rpc("release_my_pending_booking", { p_slug: "lavalle", p_code: b.code });
    const { data: ords } = await c.rpc("my_orders", { p_slug: "lavalle" });
    for (const o of ords ?? []) if (o.status === "pending_payment") await c.rpc("release_my_pending_order", { p_slug: "lavalle", p_code: o.code });
  }
  const { data: left } = await owner.from("appointments").select("id").eq("tenant_id", FRESAS_ID).eq("status", "confirmed")
    .like("client_note", `${NOTE}%`).gt("starts_at", new Date().toISOString());
  for (const a of left ?? []) {
    await owner.rpc("cancel_booking", { p_appointment: a.id, p_by: "studio", p_reason: "Limpieza del e2e",
      p_refund_mode: "refund", p_refund_method: null, p_expected: "refunded" });
  }
  const { data: refunds } = await owner.rpc("list_transfers", { p_tenant: FRESAS_ID, p_scope: "refunds" });
  for (const t of refunds ?? []) {
    if (/Cliente E2E [45]$/.test(t.client_name)) await owner.rpc("mark_transfer_refund_done", { p_tenant: FRESAS_ID, p_transfer: t.id });
  }
  // Sin saldo a favor: si no, la reserva nueva se confirmaría sola con el saldo.
  for (const email of [CLI1, CLI2]) {
    const { data: prof } = await owner.from("client_profiles").select("id").eq("tenant_id", FRESAS_ID).eq("email", email).maybeSingle();
    if (!prof) continue;
    const { data: lots } = await owner.rpc("client_credit", { p_client: prof.id });
    const left = (lots ?? []).filter((l) => new Date(l.expires_at).getTime() > Date.now()).reduce((acc, l) => acc + Number(l.remaining_minor), 0);
    if (left > 0) await owner.rpc("adjust_client_credit", { p_client: prof.id, p_amount_minor: -left, p_reason: "Limpieza del e2e de transferencias" });
  }
}
await cleanup();

/** Reserva online en el primer horario libre de Corte clásico. */
async function book(sb, phone) {
  const { data: studio } = await sb.rpc("get_public_studio", { p_slug: "lavalle" });
  const from = new Date().toISOString().slice(0, 10);
  const { data: days } = await sb.rpc("get_available_days", { p_slug: "lavalle", p_service: SEMI, p_professional: null, p_from: from, p_days: 50 });
  for (const d of (days ?? []).filter((x) => x.slots > 0).reverse()) {
    const { data: slots } = await sb.rpc("get_available_slots", { p_slug: "lavalle", p_service: SEMI, p_professional: null, p_day: d.day });
    for (const s of (slots ?? []).reverse()) {
      const { data, error } = await sb.rpc("create_online_booking", {
        p_slug: "lavalle", p_service: SEMI, p_professional: null, p_starts_at: s.starts_at ?? s,
        p_accepted_policy_version: studio[0].policy_version, p_phone: phone, p_client_note: NOTE,
      });
      if (!error) return data[0].code;
      if (!/ocupar|no está disponible/.test(error.message)) throw new Error(`No se pudo reservar: ${error.message}`);
    }
  }
  throw new Error("No encontré horarios libres para reservar");
}
const transferOf = async (sb, kind, code) => (await sb.rpc("my_transfer", { p_slug: "lavalle", p_kind: kind, p_code: code })).data;

const ownerC = await login(F, "dueno@barberialavalle.test");
const recepC = await login(F, "recepcionista@barberialavalle.test");
const proC = await login(F, "barbero@barberialavalle.test");
const cli1C = await login(F, CLI1, "/admin/invitacion?token=x");
const cli2C = await login(F, CLI2, "/admin/invitacion?token=x");

// ---------------------------------------------------------------------
// 1) El dueño elige los medios y carga los datos (con explicación y nota del contador)
// ---------------------------------------------------------------------
let r = await req(F, "/admin/pagos", { cookies: ownerC });
let h = strip(r.html);
ok(r.status === 200 && h.includes("Medios de pago") && h.includes("Automático:") && h.includes("Sin comisión:")
  && h.includes("comprobantes falsos") && h.includes("Consultalo con tu contador"), "panel: «Medios de pago» explica cada opción y la nota del contador");
r = await req(F, "/admin/pagos", { cookies: recepC });
ok(r.status === 404, "la recepción no ve «Medios de pago»");
r = await submit(F, "/admin/pagos", 'name="holder_name"', { holder_name: "Barbería Lavalle SRL", alias: "lavalle.barber", cbu: "2850590940090418135202", bank_name: "Banco Galicia" }, ownerC);
ok(strip(r.html).includes("CBU/CVU no es válido"), "un CBU mal escrito no se guarda");
r = await submit(F, "/admin/pagos", 'name="holder_name"', { holder_name: "Barbería Lavalle SRL", alias: "lavalle.barber", cbu: CBU, bank_name: "Banco Galicia" }, ownerC);
ok(strip(r.html).includes("Guardamos los datos"), "el dueño guarda alias, CBU y titular");
r = await submit(F, "/admin/pagos", "Guardar medios de pago", { mercadopago: "on", transfer: "on" }, ownerC);
ok(strip(r.html).includes("el cliente va a elegir cómo pagar"), "ofrece Mercado Pago y transferencia");

// ---------------------------------------------------------------------
// 2) El cliente reserva, elige transferencia, ve el alias y sube el comprobante
// ---------------------------------------------------------------------
const c1 = await book(cli1, "11 5000-0004");
r = await req(F, `/reserva/${c1}`, { cookies: cli1C });
h = strip(r.html);
// Con Mercado Pago configurado en el servidor, el cliente elige; sin él, solo transferencia.
ok(h.includes("con Mercado Pago")
  ? h.includes("Pagar por transferencia") && h.includes("Se confirma al instante") && h.includes("La barbería la confirma después de verificarla")
  : h.includes("Ver los datos para transferir"), "el cliente ve cómo pagar (los dos medios, o solo transferencia si Mercado Pago no está disponible)");
r = await submit(F, `/reserva/${c1}`, 'name="kind" value="booking"', {}, cli1C);
ok(r.status === 303, "«Pagar por transferencia»: vuelve a la reserva");
const t1 = await transferOf(cli1, "booking", c1);
r = await req(F, `/reserva/${c1}`, { cookies: cli1C });
h = strip(r.html);
ok(t1?.status === "awaiting_receipt" && h.includes("lavalle.barber") && h.includes("2850 5909 4009 0418 1352 01") && h.includes("Barbería Lavalle SRL")
  && h.includes(`Reserva ${c1}`) && h.includes("Ya transferí: subir comprobante"), "ve el monto exacto, alias, CBU, titular y el concepto");
r = await submit(F, `/reserva/${c1}`, 'name="transfer_id"', {}, cli1C, { receipt: TXT });
ok(strip(r.html).includes("tiene que ser una foto"), "un archivo que no es foto ni PDF se rechaza (por el contenido)");
r = await submit(F, `/reserva/${c1}`, 'name="transfer_id"', {}, cli1C, { receipt: png(1) });
ok(r.status === 303 && (r.location ?? "").includes("comprobante=1"), "sube el comprobante");
r = await req(F, `/reserva/${c1}`, { cookies: cli1C });
h = strip(r.html);
ok(h.includes("Verificando tu transferencia") && h.includes("Tu horario está apartado") && !h.includes("liberar el horario") && !h.includes("con Mercado Pago"),
  "queda «Verificando transferencia», sin Mercado Pago ni «liberar»");
r = await req(F, "/mis-turnos", { cookies: cli1C });
ok(strip(r.html).includes("Verificando transferencia"), "«Mis turnos» también lo dice");

// ---------------------------------------------------------------------
// 3) La barbería: aviso, la recepción ve pero no confirma, el dueño confirma
// ---------------------------------------------------------------------
const tid1 = (await transferOf(cli1, "booking", c1)).id;
r = await req(F, "/admin", { cookies: ownerC });
ok(strip(r.html).includes("transferencia") && strip(r.html).includes("para verificar"), "inicio del panel: aviso de transferencias para verificar");
r = await req(F, "/admin/caja/transferencias", { cookies: recepC });
ok(r.status === 200 && strip(r.html).includes("Cliente E2E 4") && strip(r.html).includes("Confirmar o rechazar lo hacen el dueño"), "recepción: ve la lista");
r = await req(F, `/admin/caja/transferencias/${tid1}`, { cookies: recepC });
ok(r.status === 200 && !strip(r.html).includes("Ya vi la plata en mi cuenta"), "recepción: en el detalle no está «confirmar»");
const { error: recepErr } = await recepSb.rpc("confirm_transfer", { p_tenant: FRESAS_ID, p_transfer: tid1, p_expected_amount: t1.amount_minor });
ok(Boolean(recepErr), "recepción: la base tampoco la deja confirmar");
r = await req(F, "/admin/caja/transferencias", { cookies: proC });
ok(r.status === 404, "el barbero no ve transferencias");
const rid = (await owner.from("transfer_receipts").select("id").eq("transfer_payment_id", tid1).limit(1).single()).data?.id;
r = await req(F, `/admin/caja/transferencias/comprobante/${rid}`, { cookies: ownerC });
ok(r.status === 307 && (r.location ?? "").includes("token="), "el comprobante se abre con una URL firmada");
r = await req(F, `/admin/caja/transferencias/comprobante/${rid}`, { cookies: proC });
ok(r.status === 404, "el barbero no abre comprobantes");
r = await req(F, `/admin/caja/transferencias/${tid1}`, { cookies: ownerC });
h = strip(r.html);
ok(h.includes("Abrí tu banco y buscá") && h.includes("Ya vi la plata en mi cuenta: confirmar") && h.includes("Pedir otro comprobante")
  && h.includes("Rechazar la transferencia"), "dueño: detalle con el recordatorio y las tres decisiones");
r = await submit(F, `/admin/caja/transferencias/${tid1}`, 'name="expected_amount"', { seen: "on" }, ownerC);
ok(r.status === 303 && (r.location ?? "").includes("ok=confirmada"), "dueño: «Ya vi la plata en mi cuenta: confirmar»");
const { data: a1 } = await owner.from("appointments").select("id, status, deposit_status").eq("tenant_id", FRESAS_ID).eq("code", c1).single();
ok(a1.status === "confirmed" && a1.deposit_status === "paid", "la reserva queda confirmada");
const { data: mv } = await owner.from("cash_movements").select("kind, method, amount_minor, session_id").eq("transfer_payment_id", tid1);
ok(mv?.length === 1 && mv[0].kind === "deposit_transfer" && mv[0].method === "transfer" && Number(mv[0].amount_minor) === Number(t1.amount_minor) && mv[0].session_id === null,
  "la caja anota la seña como transferencia (sin caja del día)");
r = await req(F, "/admin/caja/movimientos?g=deposit_transfer", { cookies: ownerC });
ok(strip(r.html).includes("Seña por transferencia") && strip(r.html).includes("Cliente E2E 4"), "movimientos: filtro «Señas por transferencia»");
r = await req(F, `/reserva/${c1}`, { cookies: cli1C });
ok(strip(r.html).includes("Pagaste") && strip(r.html).includes("por transferencia") && strip(r.html).includes("Cambios y cancelación"),
  "el cliente ve su turno confirmado y pagado por transferencia");

// ---------------------------------------------------------------------
// 4) Pedir otro comprobante y después rechazar
// ---------------------------------------------------------------------
const c2 = await book(cli2, "11 5000-0005");
r = await submit(F, `/reserva/${c2}`, 'name="kind" value="booking"', {}, cli2C);
r = await submit(F, `/reserva/${c2}`, 'name="transfer_id"', {}, cli2C, { receipt: png(2) });
const tid2 = (await transferOf(cli2, "booking", c2)).id;
r = await submit(F, `/admin/caja/transferencias/${tid2}`, 'id="resubmit-reason"', { reason: "La foto está cortada" }, ownerC);
ok(r.status === 303 && (r.location ?? "").includes("ok=pedido"), "dueño: pide otro comprobante con el motivo");
r = await req(F, `/reserva/${c2}`, { cookies: cli2C });
h = strip(r.html);
ok(h.includes("La barbería te pide otro comprobante: «La foto está cortada»") && h.includes("Tenés hasta las") && !h.includes("Prefiero pagar con Mercado Pago"),
  "el cliente ve el motivo y el plazo (y ya no puede pasar a Mercado Pago)");
r = await submit(F, `/reserva/${c2}`, 'name="transfer_id"', {}, cli2C, { receipt: png(3) });
ok(r.status === 303 && (await transferOf(cli2, "booking", c2)).status === "verifying", "sube otro: vuelve a «Verificando»");
r = await submit(F, `/admin/caja/transferencias/${tid2}`, "Rechazar la transferencia", { reason: "not_received" }, ownerC);
ok(r.status === 303 && (r.location ?? "").includes("ok=rechazada"), "dueño: rechaza (no llegó la plata)");
const { data: a2 } = await owner.from("appointments").select("status, cancelled_by").eq("tenant_id", FRESAS_ID).eq("code", c2).single();
ok(a2.status === "cancelled" && a2.cancelled_by === "studio", "la reserva se cancela y el horario queda libre");
r = await req(F, `/reserva/${c2}`, { cookies: cli2C });
ok(strip(r.html).includes("La barbería rechazó tu transferencia") && strip(r.html).includes("no encontró la transferencia"), "el cliente ve que se rechazó y por qué");
ok(((await owner.from("cash_movements").select("id").eq("transfer_payment_id", tid2)).data ?? []).length === 0, "rechazada: nada en la caja");

// ---------------------------------------------------------------------
// 5) Tienda: pedido por transferencia, stock reservado, confirmar
// ---------------------------------------------------------------------
await owner.from("shop_settings").update({ shop_enabled: true, pickup_studio_enabled: true }).eq("tenant_id", FRESAS_ID);
const { data: pid, error: pe } = await owner.rpc("save_product", { p_tenant: FRESAS_ID, p_product: null, p_data: {
  name: `Crema e2e transfer ${Date.now() % 100000}`, price_minor: 1_200_000, is_visible: true, variants: [{ stock: 2 }] } });
if (pe) throw new Error(`save_product: ${pe.message}`);
const { data: vrow } = await owner.from("product_variants").select("id").eq("product_id", pid).single();
const { data: ord, error: oe } = await cli1.rpc("create_order", {
  p_slug: "lavalle", p_items: [{ variant_id: vrow.id, quantity: 1 }], p_delivery: "pickup_studio", p_address: null,
  p_phone: "11 5000-0004", p_expected_total: 1_200_000 });
if (oe) throw new Error(`create_order: ${oe.message}`);
const oc = ord[0].code;
r = await req(F, `/compras/${oc}`, { cookies: cli1C });
ok(strip(r.html).includes("Pagar por transferencia") || strip(r.html).includes("Ver los datos para transferir"), "pedido: el cliente puede pagar por transferencia");
r = await submit(F, `/compras/${oc}`, 'name="kind" value="order"', {}, cli1C);
r = await submit(F, `/compras/${oc}`, 'name="transfer_id"', {}, cli1C, { receipt: png(4) });
r = await req(F, `/compras/${oc}`, { cookies: cli1C });
ok(strip(r.html).includes("Verificando tu transferencia") && strip(r.html).includes("Tus productos quedan reservados"), "pedido: «Verificando», productos reservados");
const stock = async () => (await owner.from("product_variants").select("stock_on_hand, stock_reserved").eq("id", vrow.id).single()).data;
ok((await stock()).stock_reserved === 1, "el stock queda reservado mientras se verifica");
const otid = (await transferOf(cli1, "order", oc)).id;
const { data: oconf, error: oce } = await owner.rpc("confirm_transfer", { p_tenant: FRESAS_ID, p_transfer: otid, p_expected_amount: 1_200_000 });
ok(!oce && oconf === "confirmed", "el dueño confirma el pedido");
const st = await stock();
ok(st.stock_reserved === 0 && st.stock_on_hand === 1, "lo reservado pasa a vendido");
const { data: omv } = await owner.from("cash_movements").select("kind").eq("transfer_payment_id", otid);
ok(omv?.[0]?.kind === "shop_sale_transfer", "la caja anota la venta por transferencia");

// ---------------------------------------------------------------------
// Dejar todo como estaba
// ---------------------------------------------------------------------
await owner.from("products").update({ archived_at: new Date().toISOString() }).eq("id", pid);
await owner.from("shop_settings").update({ shop_enabled: shopBefore.shop_enabled }).eq("tenant_id", FRESAS_ID);
await owner.rpc("set_payment_methods", { p_tenant: FRESAS_ID, p_mercadopago: methodsBefore.mercadopago_enabled, p_transfer: methodsBefore.transfer_enabled });
await cleanup();
done();
