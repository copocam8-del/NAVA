// Pruebas de punta a punta del Sprint 7: tienda. El dueño prende la tienda y carga un
// producto con talles; el cliente lo ve, compra y paga (pago simulado, solo desarrollo);
// el encargado prepara y entrega; la base no vende stock que no existe (10 compras a la
// vez por la última unidad), rechaza un total viejo y muestra "Retira pedido" en el turno.
// Requiere la app compilada (npm run build && npx next start) apuntando al Supabase de
// DESARROLLO con el seed y NEXT_PUBLIC_ENABLE_SIMULATED_PAYMENTS=true. Uso: node scripts/e2e-shop.mjs
import { done, ensureCashOpen, F, FRESAS_ID, login, ok, req, submit, supabaseAs } from "./e2e-lib.mjs";

const SEMI = "31000000-0000-4000-a000-000000000001";
const SOFI = "32000000-0000-4000-a000-000000000001";
const strip = (html) => html.replace(/<!-- -->/g, "").replace(/ /g, " ").replace(/&amp;/g, "&");
const CLI = "cliente09@e2e.test";
const tag = Math.random().toString(36).slice(2, 7);

const owner = await supabaseAs("dueno@barberialavalle.test");
await ensureCashOpen(owner); // el turno manual con seña cobrada entra en la caja (Sprint 8)
const cli = await supabaseAs(CLI);
await cli.rpc("ensure_client_profile", { p_slug: "lavalle" });
const settingsBefore = (await owner.from("shop_settings").select("*").eq("tenant_id", FRESAS_ID).single()).data;

// Limpieza: pedidos sin pagar y productos de corridas anteriores.
for (let i = 1; i <= 10; i++) {
  const sb = i === 9 ? cli : await supabaseAs(`cliente${String(i).padStart(2, "0")}@e2e.test`);
  const { data } = await sb.rpc("my_orders", { p_slug: "lavalle" });
  for (const o of data ?? []) if (o.status === "pending_payment") await sb.rpc("release_my_pending_order", { p_slug: "lavalle", p_code: o.code });
}
await owner.from("products").update({ archived_at: new Date().toISOString() }).eq("tenant_id", FRESAS_ID).like("name", "% e2e %").is("archived_at", null);

const ownerC = await login(F, "dueno@barberialavalle.test", "/admin/productos");
const managerC = await login(F, "encargado@barberialavalle.test", "/admin/pedidos");
const proC = await login(F, "barbero@barberialavalle.test", "/admin");
const cliC = await login(F, CLI, "/admin/invitacion?token=x");

// ---------------------------------------------------------------------
// 1) El dueño prende la tienda y carga un producto con talles
// ---------------------------------------------------------------------
let r = await submit(F, "/admin/productos/ajustes", 'name="pickup_text"', {
  shop_enabled: "on", pickup_studio_enabled: "on", pickup_appointment_enabled: "on", shipping_enabled: "on",
  shipping_cost: "4.500", free_shipping_from: "80.000", shipping_zone_text: "CABA y GBA", pickup_text: "Retirá de 10 a 19 h.",
}, ownerC);
ok(r.status === 200 && strip(r.html).includes("La tienda está prendida"), "ajustes: el dueño prende la tienda");

const name = `Bata e2e ${tag}`;
r = await submit(F, "/admin/productos/nuevo", 'name="variants_json"', {
  name, price: "15.000", category_id: "", description: "Bata de algodón.", low_stock_threshold: "1", is_visible: "on",
  option1_name: "Talle", option2_name: "",
  variants_json: JSON.stringify([{ option1_value: "S", stock: "3" }, { option1_value: "M", stock: "1" }]),
}, ownerC);
const productId = /\/admin\/productos\/([0-9a-f-]{36})\?guardado=1/.exec(r.location ?? "")?.[1];
ok(r.status === 303 && Boolean(productId), "producto: el dueño lo crea con dos talles y su stock");
const { data: variants } = await owner.from("product_variants").select("id, option1_value, stock_on_hand").eq("product_id", productId);
const vS = variants?.find((v) => v.option1_value === "S"), vM = variants?.find((v) => v.option1_value === "M");
ok(vS?.stock_on_hand === 3 && vM?.stock_on_hand === 1, "stock inicial por talle (S 3, M 1)");
const { data: prod } = await owner.from("products").select("slug").eq("id", productId).single();

r = await req(F, `/admin/productos/${productId}`, { cookies: ownerC });
ok(strip(r.html).includes("Disponibles 3") && strip(r.html).includes("Sumar mercadería"), "ficha del panel: stock por talle y movimientos");
r = await req(F, "/admin/productos", { cookies: proC });
ok(r.status === 404, "el barbero no ve Productos");
r = await req(F, "/admin/pedidos", { cookies: proC });
ok(r.status === 404, "el barbero no ve Pedidos");

// ---------------------------------------------------------------------
// 2) El cliente ve la tienda y la ficha (sin stock exacto salvo poco)
// ---------------------------------------------------------------------
r = await req(F, "/tienda");
ok(r.status === 200 && strip(r.html).includes(name), "tienda: muestra el producto");
r = await req(F, `/tienda/${prod.slug}`);
ok(r.status === 200 && strip(r.html).includes("Talle") && !strip(r.html).includes("stock_on_hand"), "ficha: talles, sin stock exacto");
r = await req(F, "/", { cookies: cliC });
ok(r.html.includes('href="/tienda"') && strip(r.html).includes("Tienda"), "inicio y barra: Tienda (acceso y barra de abajo)");
r = await req(F, "/mi-ficha", { cookies: cliC });
ok(r.html.includes('href="/compras"') && strip(r.html).includes("Mis compras"), "perfil: «Mis compras» con la tienda prendida");

// ---------------------------------------------------------------------
// 3) Comprar y pagar (simulado: solo desarrollo, mismo camino real en la base)
// ---------------------------------------------------------------------
const cart = [{ variant_id: vS.id, quantity: 2 }];
const { data: q } = await cli.rpc("quote_cart", { p_slug: "lavalle", p_items: cart, p_delivery: "pickup_studio" });
ok(q?.total_minor === 3_000_000 && q.delivery_options.length >= 2, "carrito: la base calcula el total y ofrece las entregas");
const { data: o1, error: o1e } = await cli.rpc("create_order", {
  p_slug: "lavalle", p_items: cart, p_delivery: "pickup_studio", p_address: null, p_phone: "11 5000-0009", p_expected_total: 3_000_000,
});
ok(!o1e && o1?.[0]?.code, "comprar: crea el pedido esperando pago");
const code1 = o1?.[0]?.code;
r = await req(F, `/compras/${code1}`, { cookies: cliC });
ok(strip(r.html).includes("Pagá tu pedido") && strip(r.html).includes("Te guardamos los productos hasta las"), "pedido: pide pagar y muestra hasta cuándo se reserva");
r = await submit(F, `/compras/${code1}`, "Simular pago aprobado", {}, cliC);
ok(r.status === 303, "pago simulado: vuelve al pedido");
r = await req(F, `/compras/${code1}`, { cookies: cliC });
ok(strip(r.html).includes("Pedido pagado") && strip(r.html).includes("En preparación"), "pedido pagado con el seguimiento");
r = await req(F, "/compras", { cookies: cliC });
ok(strip(r.html).includes(`#${code1}`), "Mis compras: aparece el pedido");
const sAfter = (await owner.from("product_variants").select("stock_on_hand, stock_reserved").eq("id", vS.id).single()).data;
ok(sAfter.stock_on_hand === 1 && sAfter.stock_reserved === 0, "stock: lo vendido se descuenta (3 − 2 = 1)");

// ---------------------------------------------------------------------
// 4) El encargado prepara y entrega
// ---------------------------------------------------------------------
const orderId = (await owner.from("orders").select("id").eq("tenant_id", FRESAS_ID).eq("code", code1).single()).data.id;
r = await req(F, "/admin/pedidos", { cookies: managerC });
ok(strip(r.html).includes(`#${code1}`), "pedidos: el encargado lo ve en «Para preparar»");
r = await submit(F, `/admin/pedidos/${orderId}`, 'value="preparing"', {}, managerC);
ok(strip(r.html).includes("Pedido en preparación"), "encargado: empezar a preparar");
r = await submit(F, `/admin/pedidos/${orderId}`, 'value="ready_for_pickup"', {}, managerC);
ok(strip(r.html).includes("Pedido listo para retirar"), "encargado: listo para retirar");
r = await req(F, `/admin/pedidos/${orderId}`, { cookies: managerC });
ok(strip(r.html).includes("Avisar por WhatsApp") && strip(r.html).includes("wa.me"), "detalle: avisar por WhatsApp");
r = await submit(F, `/admin/pedidos/${orderId}`, 'value="delivered"', {}, managerC);
ok(strip(r.html).includes("Pedido entregado"), "encargado: entregado");
r = await req(F, `/compras/${code1}`, { cookies: cliC });
ok(strip(r.html).includes("Pedido entregado"), "el cliente ve el pedido entregado");

// ---------------------------------------------------------------------
// 5) Nunca se vende lo que no hay: 10 compras a la vez por la última unidad (M)
// ---------------------------------------------------------------------
const buyers = await Promise.all(Array.from({ length: 10 }, (_, i) => supabaseAs(`cliente${String(i + 1).padStart(2, "0")}@e2e.test`)));
await Promise.all(buyers.map((b) => b.rpc("ensure_client_profile", { p_slug: "lavalle" })));
const results = await Promise.all(buyers.map((b) => b.rpc("create_order", {
  p_slug: "lavalle", p_items: [{ variant_id: vM.id, quantity: 1 }], p_delivery: "pickup_studio", p_address: null,
  p_phone: "11 5000-0000", p_expected_total: 1_500_000,
})));
const wins = results.filter((x) => !x.error);
ok(wins.length === 1, `10 compras simultáneas por la última unidad: exactamente 1 pedido (hubo ${wins.length})`);
ok(results.filter((x) => x.error && /Ya no queda/.test(x.error.message)).length === 9, "las otras 9 reciben «Ya no queda…»");
const winner = buyers[results.findIndex((x) => !x.error)];
await winner.rpc("release_my_pending_order", { p_slug: "lavalle", p_code: wins[0].data[0].code });
const mAfter = (await owner.from("product_variants").select("stock_on_hand, stock_reserved").eq("id", vM.id).single()).data;
ok(mAfter.stock_on_hand === 1 && mAfter.stock_reserved === 0, "liberado: la unidad vuelve a estar disponible");

// ---------------------------------------------------------------------
// 6) Cambió el precio con el carrito abierto: no se crea el pedido y se avisa
// ---------------------------------------------------------------------
const { data: qOld } = await cli.rpc("quote_cart", { p_slug: "lavalle", p_items: [{ variant_id: vM.id, quantity: 1 }], p_delivery: "pickup_studio" });
await owner.rpc("save_product", { p_tenant: FRESAS_ID, p_product: productId, p_data: {
  name, price_minor: 1_700_000, option1_name: "Talle", low_stock_threshold: 1, is_visible: true, photos: [],
  variants: [{ id: vS.id, option1_value: "S" }, { id: vM.id, option1_value: "M" }],
} });
const { error: changed } = await cli.rpc("create_order", {
  p_slug: "lavalle", p_items: [{ variant_id: vM.id, quantity: 1 }], p_delivery: "pickup_studio", p_address: null,
  p_phone: "11 5000-0009", p_expected_total: qOld.total_minor,
});
ok(changed && /Cambió el precio/.test(changed.message), "precio cambiado: la base no crea el pedido y avisa");

// ---------------------------------------------------------------------
// 7) Retiro en el próximo turno: aparece en la agenda y en el turno
// ---------------------------------------------------------------------
const cp = (await owner.from("client_profiles").select("id").eq("tenant_id", FRESAS_ID).eq("email", CLI).single()).data.id;
let appt;
for (let i = 0; i < 40 && !appt; i++) {
  const at = new Date(Date.now() + (24 * 50 + i * 2) * 3600_000); at.setUTCMinutes(0, 0, 0);
  const { data } = await owner.rpc("create_manual_booking", {
    p_tenant: FRESAS_ID, p_client_profile: cp, p_new_client_name: null, p_new_client_phone: null, p_service: SEMI,
    p_professional: SOFI, p_starts_at: at.toISOString(), p_force_outside_hours: true, p_paid_offline_method: "cash", p_note: "e2e sprint 7",
  });
  appt = data?.[0];
}
ok(Boolean(appt), "turno confirmado para retirar el pedido");
const { data: qa } = await cli.rpc("quote_cart", { p_slug: "lavalle", p_items: [{ variant_id: vM.id, quantity: 1 }], p_delivery: "pickup_appointment" });
ok(qa?.delivery_options.some((d) => d.method === "pickup_appointment"), "con un turno: se ofrece retirar en el turno");
const { data: o2 } = await cli.rpc("create_order", {
  p_slug: "lavalle", p_items: [{ variant_id: vM.id, quantity: 1 }], p_delivery: "pickup_appointment", p_address: null,
  p_phone: "11 5000-0009", p_expected_total: qa.total_minor,
});
await cli.rpc("dev_simulate_order_payment", { p_slug: "lavalle", p_code: o2[0].code });
const apptId = (await owner.from("appointments").select("id, starts_at").eq("tenant_id", FRESAS_ID).eq("code", appt.code).single()).data;
r = await req(F, `/admin/turnos/${apptId.id}`, { cookies: managerC });
ok(strip(r.html).includes("Retira un pedido de la tienda") && strip(r.html).includes(`#${o2[0].code}`), "detalle del turno: «Retira pedido»");
const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(apptId.starts_at));
r = await req(F, `/admin/agenda?dia=${day}`, { cookies: managerC });
ok(strip(r.html).includes(`Retira pedido #${o2[0].code}`), "agenda: el turno muestra «Retira pedido»");
// Si la barbería cancela el turno, el pedido pasa a coordinar el retiro.
await owner.rpc("cancel_booking", { p_appointment: apptId.id, p_by: "studio", p_reason: "Limpieza del e2e", p_refund_mode: "credit", p_refund_method: null, p_expected: "credited" });
r = await req(F, "/admin/pedidos", { cookies: managerC });
ok(strip(r.html).includes("Coordinar retiro"), "turno cancelado: el pedido queda para coordinar el retiro");

// ---------------------------------------------------------------------
// 8) Productos vendidos e inicio
// ---------------------------------------------------------------------
r = await req(F, "/admin/productos/vendidos?dias=7", { cookies: ownerC });
ok(strip(r.html).includes("Productos vendidos") && strip(r.html).includes(name), "productos vendidos: con lo vendido de verdad");
r = await req(F, "/admin", { cookies: ownerC });
ok(strip(r.html).includes("Ventas de la tienda este mes"), "inicio: ventas de la tienda del mes");

// Limpieza: el pedido pendiente de coordinar se cancela (con caja), el producto se archiva y
// los ajustes de la tienda vuelven a como estaban.
const o2id = (await owner.from("orders").select("id").eq("tenant_id", FRESAS_ID).eq("code", o2[0].code).single()).data.id;
await owner.rpc("cancel_order", { p_order: o2id, p_reason: "Limpieza del e2e" });
await owner.from("products").update({ archived_at: new Date().toISOString() }).eq("id", productId);
await owner.from("shop_settings").update({
  shop_enabled: settingsBefore.shop_enabled, pickup_studio_enabled: settingsBefore.pickup_studio_enabled,
  pickup_appointment_enabled: settingsBefore.pickup_appointment_enabled, shipping_enabled: settingsBefore.shipping_enabled,
  shipping_cost_minor: settingsBefore.shipping_cost_minor, free_shipping_from_minor: settingsBefore.free_shipping_from_minor,
  shipping_zone_text: settingsBefore.shipping_zone_text, pickup_text: settingsBefore.pickup_text,
}).eq("tenant_id", FRESAS_ID);
done();
