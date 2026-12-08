// Capturas de pantallas de la app (sprint de diseño), con Chrome/Edge sin ventana y el
// protocolo de DevTools (sin dependencias). Inicia sesión con las usuarias del seed de
// DESARROLLO y guarda PNG en docs/diseno/capturas/.
// Requiere la app en localhost:3000 (mejor `npm run build && npx next start`: sin el indicador de desarrollo).
// Uso: node scripts/screenshots.mjs
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { envLocal, F, login, supabaseAs } from "./e2e-lib.mjs";

const BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];
const browserPath = BROWSERS.find((p) => existsSync(p));
if (!browserPath) { console.error("No encontré Chrome ni Edge."); process.exit(1); }

const OUT = process.env.SHOT_OUT ?? "docs/diseno/capturas";
// Puerto de la app (si el 3000 está ocupado: compilar con NEXT_PUBLIC_ROOT_DOMAIN=localhost:<puerto>).
const PORT = process.env.SHOT_PORT ?? "3000";
const HOST = `lavalle.localhost:${PORT}`;
mkdirSync(OUT, { recursive: true });

const ALL_SHOTS = [
  { name: "01-inicio-estudio-celular", url: `http://${F}/`, width: 390, height: 844, full: true, as: "clienta02@e2e.test", clientLogin: true },
  { name: "02-inicio-panel-celular", url: `http://${F}/admin`, width: 390, height: 844, full: true, as: "dueno@barberialavalle.test" },
  { name: "03-inicio-panel-escritorio", url: `http://${F}/admin`, width: 1440, height: 900, full: false, as: "dueno@barberialavalle.test" },
  // Mismo tamaño que las referencias de docs/diseno (para compararlas lado a lado)
  { name: "cmp-inicio-clienta", url: `http://${F}/`, width: 426, height: 923, full: false, scale: 2, as: "clienta02@e2e.test", clientLogin: true },
  { name: "cmp-inicio-panel", url: `http://${F}/admin`, width: 1536, height: 1024, full: false, scale: 1, as: "dueno@barberialavalle.test" },
];
// Pantallas principales (sprint de diseño): node scripts/screenshots.mjs p-
const SEMI = "31000000-0000-4000-a000-000000000001";
const sbClient = await supabaseAs("clienta02@e2e.test");
const myCode = ((await sbClient.rpc("my_bookings", { p_slug: "lavalle" })).data ?? []).find((b) => b.status === "confirmed")?.code;
const OWNER = "dueno@barberialavalle.test";
const C6 = "clienta06@e2e.test";
const SOFI = "32000000-0000-4000-a000-000000000001";
const sb6 = await supabaseAs(C6);
const mine6 = (await sb6.rpc("my_bookings", { p_slug: "lavalle" })).data ?? [];
const c6Pending = mine6.find((b) => b.status === "pending_payment" && b.credit_applied_minor > 0)?.code;
const c6Cancelled = mine6.find((b) => b.status === "cancelled" && b.deposit_outcome === "credited")?.code;
// Primer horario libre de Mateo para el resumen (con el saldo de C6 cubriendo parte de la seña)
const { data: days } = await sb6.rpc("get_available_days", { p_slug: "lavalle", p_service: SEMI, p_professional: SOFI,
  p_from: new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10), p_days: 14 });
const firstDay = (days ?? []).find((x) => x.slots > 0)?.day;
const slots = firstDay ? (await sb6.rpc("get_available_slots", { p_slug: "lavalle", p_service: SEMI, p_professional: SOFI, p_day: firstDay })).data : [];
const confirmPath = slots?.[0] ? `/reservar/confirmar?${new URLSearchParams({ s: SEMI, p: SOFI, t: slots[0].starts_at })}` : null;
const sbOwner = await supabaseAs(OWNER);
const fichaId = (await sbOwner.from("client_profiles").select("id").eq("email", "clienta08@e2e.test").maybeSingle()).data?.id;
const turnoId = (await sbOwner.from("appointments").select("id").eq("status", "confirmed")
  .gt("starts_at", new Date().toISOString()).order("starts_at").limit(1).maybeSingle()).data?.id;
const C = "clienta02@e2e.test";
const m = (name, path, as, extra = {}) => ({ name: `p-${name}`, url: `http://${HOST}${path}`, width: 390, height: 844, full: true, scale: 2, as, ...extra });
const n = (name, path, as) => ({ name: `p-${name}`, url: `http://${HOST}${path}`, width: 375, height: 667, full: true, scale: 2, as, clientLogin: true });
const d = (name, path, as, extra = {}) => ({ name: `p-${name}`, url: `http://${HOST}${path}`, width: 1440, height: 900, full: true, scale: 1, as, ...extra });
// Tienda (Sprint 7): productos del seed, un pedido pagado y uno esperando pago del cliente.
const shopOn = (await sbOwner.from("shop_settings").select("shop_enabled").eq("tenant_id", "10000000-0000-4000-a000-000000000001").single()).data?.shop_enabled;
const myOrders = shopOn ? ((await sbClient.rpc("my_orders", { p_slug: "lavalle" })).data ?? []) : [];
const paidOrder = myOrders.find((o) => o.status !== "pending_payment" && o.status !== "expired" && o.status !== "cancelled")?.code;
const pendingOrder = myOrders.find((o) => o.status === "pending_payment")?.code;
const ownerOrders = shopOn ? ((await sbOwner.rpc("list_orders", { p_tenant: "10000000-0000-4000-a000-000000000001" })).data ?? []) : [];
const orderId = ownerOrders.find((o) => o.code === paidOrder)?.id;
const SHOP_PRODUCT = "50000000-0000-4000-a000-000000000003";
// Carrito de ejemplo (vive en el navegador, con la clave de src/lib/cart.ts).
const CART = JSON.stringify([
  { variant_id: "52000000-0000-4000-a000-000000000001", quantity: 1 },
  { variant_id: "52000000-0000-4000-a000-000000000004", quantity: 1 },
]);
// Caja (Sprint 8): un turno que debe y el último cierre (los deja e2e-cash).
const FRESAS = "10000000-0000-4000-a000-000000000001";
const ymdAR = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(d);
const owing = ((await sbOwner.rpc("pending_balances", { p_tenant: FRESAS, p_from: ymdAR(new Date()), p_to: ymdAR(new Date(Date.now() + 360 * 86_400_000)) })).data ?? [])[0]?.appointment_id;
const lastClose = ((await sbOwner.rpc("cash_sessions_list", { p_tenant: FRESAS, p_from: ymdAR(new Date(Date.now() - 30 * 86_400_000)), p_to: ymdAR(new Date()) })).data ?? [])
  .find((x) => x.status === "closed")?.id;
// Transferencias (Sprint 9): Lavalle ofrece los dos medios mientras se sacan las capturas; una
// reserva esperando el comprobante (clienta05) y otra verificándose (clienta04). Las limpia e2e-transfer.
const methodsBefore = (await sbOwner.rpc("get_payment_methods", { p_tenant: FRESAS })).data;
let trAwaiting = null, trVerifying = null, trVerifyingId = null;
if (methodsBefore?.account) {
  await sbOwner.rpc("set_payment_methods", { p_tenant: FRESAS, p_mercadopago: true, p_transfer: true });
  const SEMI_ = "31000000-0000-4000-a000-000000000001";
  const bookFor = async (email) => {
    const sb = await supabaseAs(email);
    await sb.rpc("ensure_client_profile", { p_slug: "lavalle" });
    const mine = ((await sb.rpc("my_bookings", { p_slug: "lavalle" })).data ?? []).find((b) => b.status === "pending_payment");
    if (mine) return { sb, code: mine.code };
    const { data: studio } = await sb.rpc("get_public_studio", { p_slug: "lavalle" });
    const { data: days } = await sb.rpc("get_available_days", { p_slug: "lavalle", p_service: SEMI_, p_professional: null, p_from: ymdAR(new Date()), p_days: 50 });
    for (const dd of (days ?? []).filter((x) => x.slots > 0).reverse()) {
      const { data: slots } = await sb.rpc("get_available_slots", { p_slug: "lavalle", p_service: SEMI_, p_professional: null, p_day: dd.day });
      for (const sl of (slots ?? []).reverse()) {
        const { data, error } = await sb.rpc("create_online_booking", { p_slug: "lavalle", p_service: SEMI_, p_professional: null,
          p_starts_at: sl.starts_at ?? sl, p_accepted_policy_version: studio[0].policy_version, p_phone: "11 5000-0099", p_client_note: "e2e sprint 9 capturas" });
        if (!error) return { sb, code: data[0].code };
      }
    }
    return { sb, code: null };
  };
  const a = await bookFor("clienta05@e2e.test");
  if (a.code) { await a.sb.rpc("start_transfer_payment", { p_slug: "lavalle", p_kind: "booking", p_code: a.code }); trAwaiting = a.code; }
  const v = await bookFor("clienta04@e2e.test");
  if (v.code) {
    const t = (await v.sb.rpc("start_transfer_payment", { p_slug: "lavalle", p_kind: "booking", p_code: v.code })).data;
    if (t?.status === "awaiting_receipt") {
      const prefix = (await v.sb.rpc("transfer_upload_prefix", { p_slug: "lavalle", p_transfer: t.id })).data;
      const PNG1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
      const path = `${prefix}${crypto.randomUUID()}.png`;
      await v.sb.storage.from("transfer-receipts").upload(path, PNG1, { contentType: "image/png" });
      const { createHash, createHmac } = await import("node:crypto");
      const sha = createHash("sha256").update(PNG1).update(String(Date.now())).digest("hex");
      // Sprint 10 · S8: firmado como lo firma el servidor (RECEIPT_SIGNING_KEY de .env.local).
      const sig = createHmac("sha256", envLocal().RECEIPT_SIGNING_KEY ?? "").update(["transfer", t.id, path, sha, "image/png", String(PNG1.length)].join("|")).digest("hex");
      await v.sb.rpc("submit_transfer_receipt", { p_slug: "lavalle", p_transfer: t.id, p_path: path, p_mime: "image/png",
        p_size: PNG1.length, p_sha256: sha, p_signature: sig });
    }
    trVerifying = v.code;
    trVerifyingId = (await v.sb.rpc("my_transfer", { p_slug: "lavalle", p_kind: "booking", p_code: v.code })).data?.id ?? null;
  }
}
ALL_SHOTS.push(
  d("90-esc-medios-de-pago", "/admin/pagos", OWNER),
  m("91-cel-medios-de-pago", "/admin/pagos", OWNER),
  ...(trAwaiting ? [n("92-375-pagar-por-transferencia", `/reserva/${trAwaiting}`, "clienta05@e2e.test")] : []),
  ...(trVerifying ? [n("93-375-verificando-transferencia", `/reserva/${trVerifying}`, "clienta04@e2e.test")] : []),
  d("94-esc-caja-transferencias", "/admin/caja/transferencias", OWNER),
  ...(trVerifyingId ? [m("95-cel-verificar-transferencia", `/admin/caja/transferencias/${trVerifyingId}`, OWNER)] : []),
);
ALL_SHOTS.push(
  m("80-cel-caja-hoy", "/admin/caja", OWNER),
  ...(owing ? [m("81-375-cobrar", `/admin/caja/cobrar/${owing}`, OWNER, { width: 375, height: 667 }), m("82-cel-turno-con-saldo", `/admin/turnos/${owing}`, OWNER)] : []),
  m("83-cel-cerrar-caja", "/admin/caja/cerrar", OWNER),
  m("84-cel-registrar-gasto", "/admin/caja/movimiento?tipo=gasto", OWNER),
  d("85-esc-caja-movimientos", "/admin/caja/movimientos?g=appointment_payment", OWNER),
  d("86-esc-caja-totales", "/admin/caja/totales?p=30", OWNER),
  ...(lastClose ? [d("87-esc-cierre", `/admin/caja/cierres/${lastClose}`, OWNER)] : []),
  ...(shopOn ? [
    m("60-cel-tienda", "/tienda", C, { clientLogin: true }),
    m("61-cel-producto", "/tienda/conjunto-de-encaje", C, { clientLogin: true }),
    m("62-cel-carrito", "/tienda/carrito", C, { clientLogin: true, wait: 3500 }),
    m("63-cel-mis-compras", "/compras", C, { clientLogin: true }),
    ...(paidOrder ? [m("64-cel-pedido", `/compras/${paidOrder}`, C, { clientLogin: true })] : []),
    ...(pendingOrder ? [n("65-375-pedido-esperando-pago", `/compras/${pendingOrder}`, C)] : []),
    n("66-375-tienda", "/tienda", C),
    m("67-cel-inicio-con-tienda", "/", C, { clientLogin: true }),
    d("70-esc-productos", "/admin/productos", OWNER),
    d("71-esc-producto", `/admin/productos/${SHOP_PRODUCT}`, OWNER),
    d("72-esc-pedidos", "/admin/pedidos?f=todos", OWNER),
    ...(orderId ? [d("73-esc-pedido", `/admin/pedidos/${orderId}`, OWNER), m("74-cel-pedido-panel", `/admin/pedidos/${orderId}`, OWNER)] : []),
    d("75-esc-vendidos", "/admin/productos/vendidos?dias=30", OWNER),
    d("76-esc-ajustes-tienda", "/admin/productos/ajustes", OWNER),
    m("77-cel-productos", "/admin/productos", OWNER),
  ] : []),
  m("01-cel-inicio-clienta", "/", C, { clientLogin: true }),
  m("02-cel-reservar-servicio", "/reservar", C, { clientLogin: true }),
  m("03-cel-reservar-dia-hora", `/reservar/${SEMI}?p=any`, C, { clientLogin: true }),
  ...(myCode ? [m("04-cel-mi-reserva", `/reserva/${myCode}`, C, { clientLogin: true })] : []),
  m("05-cel-mis-turnos", "/mi-ficha", C, { clientLogin: true }),
  m("06-cel-ingresar", "/ingresar", null),
  m("07-cel-panel-turnos", "/admin/turnos", OWNER),
  d("10-esc-panel-inicio", "/admin", OWNER),
  d("11-esc-panel-turnos", "/admin/turnos", OWNER),
  d("12-esc-panel-servicios", "/admin/servicios", OWNER),
  d("13-esc-panel-profesionales", "/admin/profesionales", OWNER),
  d("14-esc-panel-horarios", "/admin/horarios", OWNER),
  d("15-esc-panel-equipo", "/admin/equipo", OWNER),
  d("16-esc-panel-reservas", "/admin/reservas", OWNER),
  d("17-esc-panel-mercado-pago", "/admin/pagos", OWNER),
  d("18-esc-panel-pagos", "/admin/pagos/movimientos", OWNER),
  d("19-esc-panel-marca", "/admin/marca", OWNER),
  d("20-esc-panel-login", "/admin/login", null),
  m("30-cel-agenda-dia", "/admin/agenda", OWNER),
  m("31-cel-agenda-semana", "/admin/agenda?vista=semana", OWNER),
  d("32-esc-agenda-dia", "/admin/agenda", OWNER),
  d("33-esc-agenda-semana", "/admin/agenda?vista=semana", OWNER),
  m("34-cel-clientas", "/admin/clientas", OWNER),
  d("35-esc-clientas", "/admin/clientas", OWNER),
  ...(fichaId ? [d("36-esc-ficha", `/admin/clientas/${fichaId}`, OWNER), m("37-cel-ficha", `/admin/clientas/${fichaId}`, OWNER)] : []),
  d("38-esc-asistencia", "/admin/asistencia", OWNER),
  ...(turnoId ? [m("39-cel-detalle-turno", `/admin/turnos/${turnoId}`, OWNER)] : []),
  ...(myCode ? [m("40-cel-cancelar", `/reserva/${myCode}/cancelar`, C, { clientLogin: true }),
                m("41-cel-cambiar", `/reserva/${myCode}/cambiar`, C, { clientLogin: true })] : []),
  m("42-cel-agenda-profesional", "/admin/agenda", "barbero@barberialavalle.test"),
  // A 375 px (iPhone SE/mini), con el cliente de las capturas (saldo parcial, turno cancelado).
  ...(c6Pending ? [n("50-375-reserva-esperando-pago", `/reserva/${c6Pending}`, C6)] : []),
  ...(c6Cancelled ? [n("51-375-turno-cancelado", `/reserva/${c6Cancelled}`, C6)] : []),
  n("52-375-reservar-servicio", "/reservar", C6),
  n("53-375-reservar-dia-hora", `/reservar/${SEMI}?p=${SOFI}`, C6),
  ...(confirmPath ? [n("54-375-resumen-saldo-parcial", confirmPath, C6)] : []),
  n("55-375-mis-datos", "/mi-ficha", C6),
  { name: "p-21-esc-cleo", url: `http://localhost:${PORT}/`, width: 1440, height: 900, full: false, scale: 1, as: null },
  { name: "p-22-esc-cleo-admin", url: `http://admin.localhost:${PORT}/login`, width: 1440, height: 900, full: false, scale: 1, as: null },
);

// node scripts/screenshots.mjs [prefijo]  → solo las capturas cuyo nombre empieza así
const only = process.argv[2];
const SHOTS = ALL_SHOTS.filter((s) => (only ? s.name.startsWith(only) : !s.name.startsWith("cmp-")));

const port = 9333;
const profile = join(tmpdir(), `cleo-shots-${Date.now()}`);
const browser = spawn(browserPath, [
  "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run",
  "--hide-scrollbars", "--force-color-profile=srgb", "about:blank",
], { stdio: "ignore" });

async function cdpTarget() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* todavía arrancando */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("El navegador no respondió");
}

const ws = new WebSocket(await cdpTarget());
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0;
const pending = new Map();
const waiters = [];
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method) for (const w of [...waiters]) if (w.method === msg.method) { waiters.splice(waiters.indexOf(w), 1); w.resolve(msg); }
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
  ws.send(JSON.stringify({ id, method, params }));
});
const waitFor = (method) => new Promise((resolve) => waiters.push({ method, resolve }));

await send("Page.enable");
await send("Network.enable");
// La bienvenida se ve una vez por sesión: en las capturas se da por vista.
await send("Page.addScriptToEvaluateOnNewDocument", { source: 'try{sessionStorage.setItem("cleo-welcome","1")}catch(e){}' });
// Sprint 10: junta las violaciones de la CSP de cada pantalla (no debería haber ninguna).
await send("Page.addScriptToEvaluateOnNewDocument", { source:
  'window.__csp=[];document.addEventListener("securitypolicyviolation",function(e){window.__csp.push(e.effectiveDirective+" "+(e.blockedURI||"inline"))})' });
const cspViolations = [];

for (const s of SHOTS) {
  await send("Network.clearBrowserCookies");
  const cookies = s.as ? await login(F, s.as, s.clientLogin ? "/admin/invitacion?token=x" : undefined) : {};
  for (const [name, value] of Object.entries(cookies)) {
    await send("Network.setCookie", { name, value, domain: "lavalle.localhost", path: "/" });
  }
  await send("Emulation.setDeviceMetricsOverride", {
    width: s.width, height: s.height, deviceScaleFactor: s.scale ?? 2, mobile: s.width < 600,
  });
  const loaded = waitFor("Page.loadEventFired");
  await send("Page.navigate", { url: s.url });
  await loaded;
  if (s.url.endsWith("/tienda/carrito")) {
    // El carrito vive en el navegador: se carga uno de ejemplo y se recarga la página.
    await send("Runtime.evaluate", { expression: `localStorage.setItem("cleo-cart-v1", ${JSON.stringify(CART)})` });
    const again = waitFor("Page.loadEventFired");
    await send("Page.reload");
    await again;
  }
  await new Promise((r) => setTimeout(r, s.wait ?? 1500)); // fuentes, desenfoques (y la cotización del carrito)
  if (s.full) {
    // Página entera: se agranda la ventana al alto del contenido, así lo fijo (barra
    // inferior) queda abajo como en el celular.
    const { contentSize } = await send("Page.getLayoutMetrics");
    await send("Emulation.setDeviceMetricsOverride", {
      width: s.width, height: Math.ceil(contentSize.height), deviceScaleFactor: s.scale ?? 2, mobile: s.width < 600,
    });
    await new Promise((r) => setTimeout(r, 600));
  }
  const csp = (await send("Runtime.evaluate", { expression: "JSON.stringify(window.__csp||[])" })).result.value;
  for (const v of JSON.parse(csp ?? "[]")) cspViolations.push(`${s.name}: ${v}`);
  // Control: a ese ancho no puede haber desplazamiento horizontal.
  const { result } = await send("Runtime.evaluate", { expression: "document.documentElement.scrollWidth" });
  if (result.value > s.width) console.log(`AVISO  ${s.name}: desplazamiento horizontal (${result.value} px > ${s.width} px)`);
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(OUT, `${s.name}.png`), Buffer.from(data, "base64"));
  console.log(`ok  ${OUT}/${s.name}.png`);
}

ws.close();
browser.kill();
console.log(cspViolations.length ? `\nCSP: ${cspViolations.length} violaciones\n  ${[...new Set(cspViolations)].join("\n  ")}` : "\nCSP: sin violaciones");
if (methodsBefore) {
  await sbOwner.rpc("set_payment_methods", { p_tenant: FRESAS, p_mercadopago: methodsBefore.mercadopago_enabled, p_transfer: methodsBefore.transfer_enabled });
}
process.exit(cspViolations.length && process.env.CSP_STRICT ? 1 : 0);
