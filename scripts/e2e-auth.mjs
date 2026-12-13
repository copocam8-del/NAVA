// Pruebas de punta a punta del acceso (equipo, NAVA Admin, marca blanca).
// Requiere: `npm run build && npx next start -p 3000` apuntando al Supabase de DESARROLLO
// con el seed aplicado. Uso: node scripts/e2e-auth.mjs

import { CAPTCHA_TEST_TOKEN, completeMfa, E2E_IP, PASS, supabaseAs } from "./e2e-lib.mjs";
let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) fails++; };

import http from "node:http";
async function req(host, path, { method = "GET", body, cookies = {}, captcha = true } = {}) {
  if (body instanceof FormData && captcha && !body.has("captcha_token")) body.set("captcha_token", CAPTCHA_TEST_TOKEN);
  // node:http (fetch ignora el header Host)
  const headers = { host, "x-forwarded-for": E2E_IP };
  const c = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
  if (c) headers.cookie = c;
  let payload;
  if (body) {
    const r = new Request("http://x/", { method: "POST", body });
    payload = Buffer.from(await r.arrayBuffer());
    headers["content-type"] = r.headers.get("content-type");
    headers["content-length"] = payload.length;
    headers["origin"] = `http://${host}`;
  }
  return new Promise((resolve, reject) => {
    const rq = http.request({ host: "localhost", port: Number(process.env.E2E_PORT ?? 3000), path, method, headers }, (res) => {
      let html = ""; res.setEncoding("utf8");
      res.on("data", (d) => (html += d));
      res.on("end", () => {
        const set = {};
        for (const sc of res.headers["set-cookie"] ?? []) {
          const [kv] = sc.split(";"); const i = kv.indexOf("=");
          set[kv.slice(0, i)] = kv.slice(i + 1);
        }
        resolve({ status: res.statusCode, location: res.headers.location ?? null, html, set, headers: res.headers });
      });
    });
    rq.on("error", reject);
    if (payload) rq.write(payload);
    rq.end();
  });
}

function formFields(html, marker) {
  // Toma el <form> que contiene `marker` y devuelve sus inputs ocultos.
  const forms = html.split("<form").slice(1).map((f) => "<form" + f.split("</form>")[0]);
  const form = forms.find((f) => f.includes(marker));
  if (!form) throw new Error("No encontré el formulario " + marker);
  const fd = new FormData();
  for (const m of form.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) {
    const name = /name="([^"]*)"/.exec(m[0])?.[1]; const value = /value="([^"]*)"/.exec(m[0])?.[1] ?? "";
    if (name) fd.append(name.replace(/&amp;/g, "&"), value.replace(/&amp;/g, "&").replace(/&quot;/g, '"'));
  }
  return fd;
}

async function login(host, email, password = PASS, next) {
  const page = await req(host, "/admin/login" + (next ? `?next=${encodeURIComponent(next)}` : ""));
  const fd = formFields(page.html, 'name="email"');
  fd.append("email", email); fd.append("password", password);
  return req(host, "/admin/login", { method: "POST", body: fd });
}

const F = "lavalle.localhost:3000", E = "estudio-prueba.localhost:3000";

let r = await req(F, "/admin");
ok(r.status === 307 && r.location?.includes("/admin/login?next=%2Fadmin"), `sin sesión, /admin redirige al login (HTTP ${r.status})`);

r = await req(F, "/admin/login");
ok(r.status === 200 && r.html.includes("<title>Ingresar al panel · Barbería Lavalle</title>"), "login con el nombre de la barbería en el título");
ok(r.html.includes('aria-label="NAVA"'), "el login de la barbería muestra la marca NAVA (Lavalle no activó su marca propia)");

r = await login(F, "dueno@barberialavalle.test", "incorrecta-123");
ok(r.html.includes("Email o contraseña incorrectos.") && !Object.keys(r.set).some((k) => k.startsWith("sb-")), "contraseña incorrecta: error genérico y sin sesión");

r = await login(F, "duena@estudioprueba.test");
ok(r.html.includes("Email o contraseña incorrectos.") && !Object.values(r.set).some((v) => v && v.length > 20),
   "dueño de OTRA barbería: mismo error genérico y sin sesión");

r = await login(F, "dueno@barberialavalle.test");
const sessPw = Object.fromEntries(Object.entries(r.set).filter(([k, v]) => k.startsWith("sb-") && v));
ok(r.status === 303 && r.location === "/admin" && Object.keys(sessPw).length > 0, `dueño de Lavalle: login ok → 303 /admin con cookie de sesión`);

// Dos pasos (Sprint 10 · §5): con la contraseña sola, el panel pide el código.
r = await req(F, "/admin", { cookies: sessPw });
ok(r.status === 307 && r.location?.startsWith("/admin/dos-pasos"), `dueño sin el código: /admin manda a los dos pasos (${r.location})`);
r = await req(F, "/admin/caja", { cookies: sessPw });
ok(r.status === 307 && r.location?.startsWith("/admin/dos-pasos"), "dueño sin el código: tampoco entra a la caja");
r = await req(F, "/admin/dos-pasos", { cookies: sessPw });
ok(r.status === 200 && r.html.includes("Código de verificación") && r.html.includes('name="code"'), "dos pasos: pide el código de 6 números");
{
  const fd = formFields(r.html, 'name="code"'); fd.set("code", "000000");
  const bad = await req(F, "/admin/dos-pasos", { method: "POST", body: fd, cookies: sessPw });
  ok(bad.html.includes("El código no es correcto"), "dos pasos: un código incorrecto no entra");
}
const sess = await completeMfa(F, sessPw, "dueno@barberialavalle.test");
ok(Object.keys(sess).length > 0 && sess !== sessPw, "dos pasos: con el código de la app, la sesión queda verificada");

r = await req(F, "/admin", { cookies: sess });
ok(r.status === 200 && (r.html.includes("Hola,") || r.html.includes("Panel de la barbería")) && r.html.includes("Dueño"), "dueño: ve el panel con su rol");
ok(r.html.includes("Equipo") && r.html.includes("Marca"), "dueño: ve Equipo y Marca en la navegación");
ok(r.html.includes('aria-label="NAVA"'), "el panel de la barbería muestra la marca NAVA por defecto");

r = await req(E, "/admin", { cookies: sess });
ok(r.status === 404, `la sesión de Lavalle llevada a mano a Barbería Prueba → 404 (HTTP ${r.status})`);

r = await req("admin.localhost:3000", "/", { cookies: sess });
ok(r.status === 404, `la sesión del dueño en NAVA Admin → 404 (HTTP ${r.status})`);

r = await req(F, "/admin/login", { cookies: sess });
ok(r.status === 307 && r.location === "/admin", "con sesión, /admin/login lleva al panel");

r = await login(F, "barbero@barberialavalle.test");
const pro = Object.fromEntries(Object.entries(r.set).filter(([k, v]) => k.startsWith("sb-") && v));
r = await req(F, "/admin", { cookies: pro });
ok(r.status === 200 && r.html.includes("Barbero") && !r.html.includes(">Equipo<") && !r.html.includes(">Marca<"),
   "barbero: entra, sin Equipo ni Marca en la navegación");

r = await login(F, "dueno@barberialavalle.test", PASS, "//evil.com");
ok(r.status === 303 && r.location === "/admin", `next=//evil.com se ignora (va a ${r.location})`);

r = await req(F, "/admin/invitacion?token=abc");
ok(r.html.includes("no es válido"), "invitación con token inválido: mensaje claro");
r = await req(F, "/admin/invitacion?token=" + "a".repeat(64));
ok(r.html.includes("no es válido"), "invitación inexistente: mensaje claro");

r = await req("admin.localhost:3000", "/");
ok(r.status === 307 && r.location === "/login", "NAVA Admin sin sesión → /login");
const ap = await req("admin.localhost:3000", "/login");
const afd = formFields(ap.html, 'name="email"'); afd.append("email", "admin@nava.test"); afd.append("password", PASS);
r = await req("admin.localhost:3000", "/login", { method: "POST", body: afd });
const admPw = Object.fromEntries(Object.entries(r.set).filter(([k, v]) => k.startsWith("sb-") && v));
r = await req("admin.localhost:3000", "/", { cookies: admPw });
ok(r.status === 307 && r.location === "/dos-pasos", "NAVA Admin sin el código → pantalla de los dos pasos");
const adm = await completeMfa("admin.localhost:3000", admPw, "admin@nava.test", "/dos-pasos");
r = await req("admin.localhost:3000", "/", { cookies: adm });
ok(r.status === 200 && r.html.includes("admin@nava.test"), "NAVA Admin: la superadministradora entra");
const bfd = formFields(ap.html, 'name="email"'); bfd.append("email", "dueno@barberialavalle.test"); bfd.append("password", PASS);
r = await req("admin.localhost:3000", "/login", { method: "POST", body: bfd });
ok(r.html.includes("Email o contraseña incorrectos.") || r.html.includes("Hubo demasiados intentos"), "NAVA Admin: un dueño no puede entrar");

// Encabezados de seguridad (Sprint 10 · §3) en el sitio, el panel y NAVA Admin.
for (const [host, path] of [[F, "/"], [F, "/admin/login"], ["admin.localhost:3000", "/login"], ["localhost:3000", "/"]]) {
  const h = (await req(host, path)).headers;
  const csp = String(h["content-security-policy"] ?? "");
  ok(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/.test(csp) && csp.includes("frame-ancestors 'none'") && csp.includes("object-src 'none'")
     && h["x-frame-options"] === "DENY" && h["x-content-type-options"] === "nosniff" && h["referrer-policy"] && h["permissions-policy"],
     `encabezados de seguridad en ${host}${path}`);
}
{
  const a = String((await req(F, "/")).headers["content-security-policy"]).match(/'nonce-([^']+)'/)?.[1];
  const b = String((await req(F, "/")).headers["content-security-policy"]).match(/'nonce-([^']+)'/)?.[1];
  ok(a && b && a !== b, "CSP: un nonce distinto en cada request");
}

r = await req(F, "/");
ok(r.status === 200 && r.html.includes("<title>Barbería Lavalle</title>") && r.html.includes('aria-label="NAVA"'), "sitio público de Lavalle: 200, su nombre en el título y la marca NAVA");
r = await req("no-existe.localhost:3000", "/");
ok(r.status === 404, `barbería inexistente → 404 real (HTTP ${r.status})`);

// ---------------------------------------------------------------------
// Equipo e invitación de punta a punta (con limpieza al final)
// ---------------------------------------------------------------------
const owner = sess;
r = await req(F, "/admin/equipo", { cookies: owner });
ok(r.status === 200 && /Personas \((<!-- -->)?4(<!-- -->)?\)/.test(r.html), "equipo: el dueño ve a las 4 personas (con la recepcionista del seed)");
ok(r.html.includes("Crear link de invitación"), "equipo: el dueño ve el formulario de invitación");
const roleId = /<option value="([0-9a-f-]{36})"[^>]*>Recepción<\/option>/.exec(r.html)?.[1];
ok(Boolean(roleId), "equipo: el rol Recepción está entre los que puede asignar");

r = await req(F, "/admin/equipo", { cookies: pro });
ok(r.status === 404, `equipo: un barbero (sin team.read) → 404 (HTTP ${r.status})`);

async function invite(email) {
  const page = await req(F, "/admin/equipo", { cookies: owner });
  const fd = formFields(page.html, 'name="role_id"');
  fd.append("email", email);
  fd.append("role_id", roleId);
  return req(F, "/admin/equipo", { method: "POST", body: fd, cookies: owner });
}

r = await invite("dueno@barberialavalle.test");
ok(r.html.includes("Esa persona ya forma parte de la barbería"), "invitar a alguien que ya está: mensaje claro");

r = await invite("externa@otro.test");
const token = /invitacion\?token=([0-9a-f]{64})/.exec(r.html)?.[1];
ok(Boolean(token) && r.html.includes("una sola vez"), "invitar: genera el link y avisa que se muestra una sola vez");
ok(r.html.includes("wa.me/?text="), "invitar: ofrece enviarlo por WhatsApp");

r = await req(E, `/admin/invitacion?token=${token}`);
ok(r.html.includes("es de otra barbería"), "el link abierto en otra barbería: «es de otra barbería»");

r = await req(F, `/admin/invitacion?token=${token}`);
ok(r.html.includes("Recepción") && r.html.includes("e***@otro.test") && r.html.includes("Crear cuenta"),
   "invitación sin sesión: muestra rol, email enmascarado y crear cuenta");
ok(r.html.includes('name="referrer" content="no-referrer"'), "invitación: el token no viaja como Referer");

r = await login(F, "externa@otro.test", PASS, `/admin/invitacion?token=${token}`);
const ext = Object.fromEntries(Object.entries(r.set).filter(([k, v]) => k.startsWith("sb-") && v));
ok(r.status === 303 && r.location === `/admin/invitacion?token=${token}`,
   "quien todavía no es del equipo puede ingresar para aceptar");

r = await req(F, `/admin/invitacion?token=${token}`, { cookies: ext });
ok(r.html.includes("Aceptar invitación") && r.html.includes("externa@otro.test"), "con sesión: botón para aceptar");
const acceptFd = formFields(r.html, "Aceptar invitación");
r = await req(F, `/admin/invitacion?token=${token}`, { method: "POST", body: acceptFd, cookies: ext });
ok(r.status === 303 && r.location === "/admin", `aceptar → 303 /admin (HTTP ${r.status})`);
r = await req(F, "/admin", { cookies: ext });
ok(r.status === 200 && r.html.includes("Recepción"), "después de aceptar entra al panel como Recepción");
r = await req(F, `/admin/invitacion?token=${token}`);
ok(r.html.includes("ya se usó"), "el link no sirve dos veces");

// Limpieza: el dueño da de baja a la persona (por la API, con RLS) para poder repetir.
const { readFileSync } = await import("node:fs");
// Con el código de dos pasos (la base lo exige al dueño).
const sb = await supabaseAs("dueno@barberialavalle.test");
const team = await sb.rpc("team_members", { p_tenant: "10000000-0000-4000-a000-000000000001" });
const extId = team.data?.find((m) => m.email === "externa@otro.test")?.membership_id;
const baja = await sb.from("memberships").update({ status: "revoked" }).eq("id", extId).select("id");
ok(!baja.error && baja.data?.length === 1, "limpieza: la persona invitada queda dada de baja");
r = await req(F, "/admin", { cookies: ext });
ok(r.status === 404, `después de la baja pierde el acceso al instante (HTTP ${r.status})`);

// ---------------------------------------------------------------------
// Clientes: Google y "Mis datos"
// ---------------------------------------------------------------------
r = await req(F, "/");
ok(r.html.includes('href="/ingresar"'), "sitio: ofrece Ingresar a quien no tiene sesión");
r = await req(F, "/ingresar");
ok(r.status === 200 && r.html.includes("Continuar con Google") && r.html.includes('aria-label="NAVA"'), "ingresar: botón de Google, con la marca NAVA");
const gfd = formFields(r.html, "Continuar con Google");
r = await req(F, "/ingresar", { method: "POST", body: gfd });
const authorize = r.location ? new URL(r.location) : null;
ok(r.status === 303 && authorize?.pathname === "/auth/v1/authorize" && authorize.searchParams.get("provider") === "google",
   "Google: redirige al authorize de Supabase con provider=google");
ok(authorize?.searchParams.get("redirect_to") === "http://lavalle.localhost:3000/auth/callback?next=%2Fmi-ficha",
   "Google: vuelve al callback de la MISMA barbería");
ok(Boolean(authorize?.searchParams.get("code_challenge")) && Object.keys(r.set).some((k) => k.endsWith("-code-verifier")),
   "Google: usa PKCE (code_challenge + verificador en cookie del host)");

r = await req(F, "/auth/callback");
ok(r.status === 307 && r.location === "http://lavalle.localhost:3000/ingresar?error=google", "callback sin código → vuelve a ingresar con error");
r = await req(F, "/auth/callback?code=falso");
ok(r.status === 307 && r.location?.endsWith("/ingresar?error=google"), "callback con código inválido → error, sin sesión");
r = await req(F, "/mi-ficha");
ok(r.status === 307 && r.location === "/ingresar?next=%2Fmi-ficha", "mis datos sin sesión → ingresar");

// Sesión de prueba (cuenta con contraseña del seed) para ejercitar "Mis datos".
r = await login(F, "externa@otro.test", PASS, "/admin/invitacion?token=x");
const cli = Object.fromEntries(Object.entries(r.set).filter(([k, v]) => k.startsWith("sb-") && v));
r = await req(F, "/mi-ficha", { cookies: cli });
if (r.html.includes("Crear mi ficha")) {
  const cfd = formFields(r.html, "Crear mi ficha");
  const c = await req(F, "/mi-ficha", { method: "POST", body: cfd, cookies: cli });
  ok(c.status === 303 && c.location === "/mi-ficha", "mis datos: crear la ficha");
  r = await req(F, "/mi-ficha", { cookies: cli });
}
ok(r.status === 200 && r.html.includes("Nombre y apellido") && r.html.includes("externa@otro.test"), "mis datos: muestra su ficha");
const pfd = formFields(r.html, 'name="full_name"');
pfd.append("full_name", "Externa E2E"); pfd.append("phone", "telefono-malo");
r = await req(F, "/mi-ficha", { method: "POST", body: pfd, cookies: cli });
ok(r.html.includes("Ese teléfono no parece válido"), "mis datos: valida el teléfono en el servidor");
const pfd2 = formFields(r.html, 'name="full_name"');
pfd2.append("full_name", "Externa E2E"); pfd2.append("phone", "+54 11 5555-0000");
r = await req(F, "/mi-ficha", { method: "POST", body: pfd2, cookies: cli });
ok(r.html.includes("guardamos tus datos"), "mis datos: guarda nombre y teléfono");
// La cookie identifica a la PERSONA (el navegador la limita al host). Copiada a mano a
// otra barbería sigue siendo el mismo cliente: ahí ve solo su ficha de ESA barbería.
r = await req(E, "/mi-ficha", { cookies: cli });
ok(r.status === 200 && r.html.includes("Crear mi ficha") && !r.html.includes("Externa E2E") && !r.html.includes("5555-0000"),
   "en otra barbería, la misma cuenta no ve los datos que cargó en Lavalle");

// ---------------------------------------------------------------------
// Marca de la barbería: colores y logo (Storage real), con limpieza al final
// ---------------------------------------------------------------------
r = await req(F, "/admin/marca", { cookies: pro });
ok(r.status === 404, `marca: un barbero (sin settings.manage) → 404 (HTTP ${r.status})`);
r = await req(F, "/admin/marca", { cookies: owner });
ok(r.status === 200 && r.html.includes("Guardar marca"), "marca: el dueño ve el formulario");

async function saveBrand(fields, logo, icon, cover) {
  const page = await req(F, "/admin/marca", { cookies: owner });
  const fd = formFields(page.html, "Guardar marca");
  fd.set("show", "name");
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  if (logo) fd.set("logo", new Blob([logo.bytes], { type: logo.type }), logo.name);
  if (icon) fd.set("icon", new Blob([icon.bytes], { type: icon.type }), icon.name);
  if (cover) fd.set("cover", new Blob([cover.bytes], { type: cover.type }), cover.name);
  return req(F, "/admin/marca", { method: "POST", body: fd, cookies: owner });
}
const FRESAS_FOLDER = "10000000-0000-4000-a000-000000000001";
const brandFiles = async () => ((await sb.storage.from("brand").list(FRESAS_FOLDER)).data ?? []).map((o) => o.name);

r = await saveBrand({ enabled: "on", primary: "", accent: "", background: "#f5f0e6" });
ok(r.html.includes("El fondo es demasiado claro"), "marca: un fondo claro se rechaza en el servidor (el tema es oscuro)");
const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
r = await saveBrand({ primary: "", accent: "", background: "" }, { bytes: svg, type: "image/png", name: "logo.png" });
ok(r.html.includes("JPG, PNG o WebP"), "marca: un SVG disfrazado de .png se rechaza (se miran los bytes)");
r = await saveBrand({ primary: "", accent: "", background: "" }, null, { bytes: svg, type: "image/png", name: "icono.png" });
ok(r.html.includes("JPG, PNG o WebP"), "marca: un SVG disfrazado de .png tampoco sirve como ícono");
r = await saveBrand({ enabled: "on", show: "logo" });
ok(r.html.includes("no hay ningún logo cargado"), "marca: «Logo» sin logo cargado no se guarda (mensaje claro)");

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
r = await saveBrand({ show: "logo", primary: "#e91e63", accent: "#b28324", background: "#1a1416" }, { bytes: png, type: "image/png", name: "logo.png" });
ok(r.html.includes("guardamos la marca"), "marca: guarda colores y logo («Logo») con la marca propia apagada");
r = await req(F, "/");
ok(!r.html.includes("--primary:#e91e63") && !r.html.includes("/public/brand/") && r.html.includes('aria-label="NAVA"'),
   "marca propia apagada: el sitio sigue con la marca NAVA aunque haya colores y logo guardados");
r = await saveBrand({ enabled: "on", show: "logo", primary: "#e91e63", accent: "#b28324", background: "#1a1416" });
ok(r.html.includes("guardamos la marca"), "marca: activa la marca propia");

r = await req(F, "/");
const logoSrc = /<img src="([^"]+\/storage\/v1\/object\/public\/brand\/[^"]+\.webp)"/.exec(r.html)?.[1];
ok(r.html.includes("--primary:#e91e63") && r.html.includes("--primary-foreground:#000000") && r.html.includes("--background:#1a1416"),
   "marca propia: el sitio aplica los colores de la barbería");
ok(Boolean(logoSrc) && !r.html.includes(">Barbería Lavalle</span>") && r.html.includes('aria-label="NAVA"'),
   "«Logo»: el logo de la barbería, SIN el nombre, con el logo de NAVA chiquito");
const logoRes = logoSrc ? await fetch(logoSrc.replace(/&amp;/g, "&")) : null;
ok(logoRes?.status === 200 && logoRes.headers.get("content-type") === "image/webp", "el logo se guarda comprimido (WebP) y se sirve desde Storage");
const iconV0 = /rel="icon" href="(\/app\/icono\/192\?v=[0-9a-f]{12})"/.exec(r.html)?.[1];
r = await req(E, "/");
ok(!r.html.includes("#e91e63") && !r.html.includes("/public/brand/"), "Barbería Prueba no hereda la marca de Lavalle");

r = await saveBrand({ enabled: "on", show: "name", primary: "#e91e63", accent: "#b28324", background: "#1a1416" });
r = await req(F, "/");
ok(r.html.includes(">Barbería Lavalle</span>") && !r.html.includes("/public/brand/") && !/<img[^>]*data-brand-text/.test(r.html),
   "«Nombre»: el nombre de la barbería grande, SIN el logo");
r = await saveBrand({ enabled: "on", show: "logo", primary: "#e91e63", accent: "#b28324", background: "#1a1416", remove_logo: "on" });
ok(r.html.includes("no hay ningún logo cargado"), "«Logo» y «Quitar el logo» a la vez: no se guarda");

// Ícono de la app: aparte del logo, en la carpeta de la barbería
r = await saveBrand({ enabled: "on", show: "name", primary: "#e91e63", accent: "#b28324", background: "#1a1416" }, null, { bytes: png, type: "image/png", name: "icono.png" });
ok(r.html.includes("guardamos la marca"), "marca: sube el ícono de la app");
ok((await brandFiles()).some((n) => /^icon-[0-9a-f-]{36}\.webp$/.test(n)), "el ícono queda en la carpeta de la barbería, en WebP");
r = await req(F, "/");
const iconV1 = /rel="icon" href="(\/app\/icono\/192\?v=[0-9a-f]{12})"/.exec(r.html)?.[1];
ok(Boolean(iconV0 && iconV1) && iconV0 !== iconV1, "con ícono cargado, el ícono de la app cambia (sale del ícono, no del logo)");
r = await req(F, "/admin/marca", { cookies: owner });
ok(r.html.includes("Quitar el ícono") && r.html.includes("data-app-icon-preview") && r.html.includes(`/public/brand/${FRESAS_FOLDER}/icon-`), "Marca: vista previa del ícono y «Quitar el ícono»");

// Foto de portada (bienvenida): por defecto sin foto (negro liso); con la marca propia y una foto, la de la barbería
r = await req(F, "/");
ok(r.html.includes("cleo-welcome") && !r.html.includes("cleo-welcome-photo") && !r.html.includes("/fondos/") && !r.html.includes(`/public/brand/${FRESAS_FOLDER}/cover-`),
   "bienvenida: sin foto de portada, sin foto (negro liso con el logo)");
r = await saveBrand({ enabled: "on", show: "name", primary: "#e91e63", accent: "#b28324", background: "#1a1416" }, null, null, { bytes: svg, type: "image/png", name: "portada.png" });
ok(r.html.includes("JPG, PNG o WebP"), "marca: un SVG disfrazado de .png tampoco sirve como foto de portada");
r = await saveBrand({ enabled: "on", show: "name", primary: "#e91e63", accent: "#b28324", background: "#1a1416" }, null, null, { bytes: png, type: "image/png", name: "portada.png" });
ok(r.html.includes("guardamos la marca"), "marca: sube la foto de portada");
ok((await brandFiles()).some((n) => /^cover-[0-9a-f-]{36}\.webp$/.test(n)), "la portada queda en la carpeta de la barbería, en WebP");
r = await req(F, "/");
ok(r.html.includes(`/public/brand/${FRESAS_FOLDER}/cover-`) && !r.html.includes("/fondos/"),
   "bienvenida con la marca propia: la foto de portada de la barbería");
r = await req(F, "/admin/marca", { cookies: owner });
ok(r.html.includes("Quitar la foto de portada"), "Marca: «Quitar la foto de portada»");
r = await saveBrand({ show: "name", primary: "#e91e63", accent: "#b28324", background: "#1a1416" });
r = await req(F, "/");
ok(!r.html.includes("cleo-welcome-photo") && !r.html.includes(`/public/brand/${FRESAS_FOLDER}/cover-`),
   "marca propia apagada: la bienvenida vuelve a negro liso (la portada queda guardada)");
ok((await brandFiles()).some((n) => n.startsWith("cover-")), "con la marca apagada, la portada no se borra");

r = await saveBrand({ primary: "", accent: "", background: "", remove_logo: "on", remove_icon: "on", remove_cover: "on" });
ok(r.html.includes("guardamos la marca"), "limpieza: apaga la marca propia, vuelve a los colores de NAVA y quita logo, ícono y portada");
// La URL pública puede seguir respondiendo un rato por la caché del CDN de Supabase;
// lo que importa es que el archivo ya no esté en Storage.
const left = await brandFiles();
ok(left.filter((n) => n.startsWith("logo-") || n.startsWith("icon-") || n.startsWith("cover-")).length === 0,
   "limpieza: los archivos del logo, el ícono y la portada anteriores se borraron de Storage");
r = await req(F, "/");
ok(!r.html.includes("--primary:") && !r.html.includes("/public/brand/") && r.html.includes('aria-label="NAVA"'), "sitio de Lavalle: con la marca NAVA otra vez");

console.log(fails ? `\n${fails} FALLARON` : "\nTodo ok");
// Captcha (Sprint 10 · §4): con la clave del sitio configurada, sin token no se intenta.
if (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || readFileSync(".env.local", "utf8").includes("NEXT_PUBLIC_TURNSTILE_SITE_KEY=1")) {
  const p = await req(F, "/admin/login");
  const f = formFields(p.html, 'name="email"'); f.append("email", "dueno@barberialavalle.test"); f.append("password", PASS);
  r = await req(F, "/admin/login", { method: "POST", body: f, captcha: false });
  ok(r.html.includes("No pudimos comprobar que no sos un robot") && !Object.keys(r.set).some((k) => k.startsWith("sb-")), "captcha: login del panel sin token → no entra y pide recargar");
}

// Límite de intentos del panel y de NAVA Admin (Sprint 10 · S1), con emails nuevos en cada corrida.
const tag = Date.now().toString(36);
const strip = (h) => h.replace(/<[^>]+>/g, " ");
let lastPanel = "";
for (let i = 1; i <= 5; i++) lastPanel = strip((await login(F, `bloqueo-${tag}@panel.test`, "incorrecta-123")).html);
ok(lastPanel.includes("Hubo demasiados intentos"), "panel: 5 contraseñas incorrectas bloquean ese email un rato");
r = await login(F, `bloqueo-${tag}@panel.test`, "incorrecta-123");
ok(strip(r.html).includes("Hubo demasiados intentos"), "panel: bloqueado, sigue bloqueado");
let lastAdmin = "";
for (let i = 1; i <= 3; i++) {
  const p = await req("admin.localhost:3000", "/login");
  const f = formFields(p.html, 'name="email"'); f.append("email", `bloqueo-${tag}@admin.test`); f.append("password", "incorrecta-123");
  lastAdmin = strip((await req("admin.localhost:3000", "/login", { method: "POST", body: f })).html);
}
ok(lastAdmin.includes("Hubo demasiados intentos"), "NAVA Admin: 3 contraseñas incorrectas bloquean ese email");
{
  const p = await req(F, "/admin/recuperar");
  let last = "";
  for (let i = 1; i <= 4; i++) {
    const f = formFields(p.html, 'name="email"'); f.append("email", `bloqueo-${tag}@recuperar.test`);
    last = strip((await req(F, "/admin/recuperar", { method: "POST", body: f })).html);
  }
  ok(last.includes("Hubo demasiados intentos"), "panel: «olvidé mi contraseña» se limita a 3 por hora");
}

process.exit(fails ? 1 : 0);
