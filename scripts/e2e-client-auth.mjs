// Pruebas de punta a punta del acceso de clientes con email y contraseña
// (docs/acceso-clientas-plan.md): pantalla con Google y «o con tu email», registro
// (validaciones y «ya tenés cuenta»), confirmar el email, ingresar, contraseña
// incorrecta y bloqueo, olvidé mi contraseña y la misma cuenta en otra barbería.
// Links de email: sirven en otro navegador (token_hash, sin cookies del registro); con error
// (vencido, inválido, ya usado) muestran «Reenviarme el link» y nunca siguen de largo; si había
// otra sesión abierta, la cierran y entran con la cuenta del link.
//
// El SMTP de Supabase de DESARROLLO no envía a direcciones de prueba: la cuenta nueva se
// crea con la API de administración (como haría el registro) y los links de los emails
// se generan con esa API. Todo lo demás pasa por la app.
// Requiere la app compilada contra el Supabase de DESARROLLO y SUPABASE_SECRET_KEY en .env.local.
// Uso: node scripts/e2e-client-auth.mjs  (E2E_PORT=… si no es el 3000)
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { done, E, F, FRESAS_ID, login, ok, req, submit, supabaseAs } from "./e2e-lib.mjs";

const strip = (h) => h.replace(/<!-- -->/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;/g, "'");
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
  .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
if (!env.SUPABASE_SECRET_KEY) { console.error("Falta SUPABASE_SECRET_KEY (DESARROLLO) en .env.local"); process.exit(1); }
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const clearThrottle = () => admin.from("auth_rate_limits").delete().neq("key_hash", "");
const merge = (a, b) => ({ ...a, ...Object.fromEntries(Object.entries(b).filter(([k, v]) => k.startsWith("sb-") && v)) });
/** Cookies del navegador después de una respuesta (las borradas se van). */
const apply = (jar, set) => {
  const out = { ...jar };
  for (const [k, v] of Object.entries(set)) if (k.startsWith("sb-")) { if (v) out[k] = v; else delete out[k]; }
  return out;
};

/**
 * Abre un link de email como lo arma la plantilla (supabase/templates/): la dirección de vuelta
 * de la barbería + `&token_hash=…&type=…`. Por defecto, en un navegador SIN nada del registro
 * (otro navegador, la app de Gmail, el celular); `cookies` = lo que ese navegador ya tenía.
 */
async function openEmailLink(host, tokenHash, type, next, cookies = {}) {
  return pressConfirm(host, `/auth/confirm?next=${encodeURIComponent(next)}&token_hash=${tokenHash}&type=${type}`, cookies);
}

/**
 * Link con token_hash: abrirlo NO lo verifica (los antivirus de correo lo abren solos), solo
 * muestra la pantalla «Confirmar»; se verifica al tocar el botón. `scanned` = cuántas veces lo
 * abre antes un antivirus (no tiene que gastarlo ni tocar la sesión).
 */
async function pressConfirm(host, path, cookies = {}, scanned = 1) {
  let r;
  for (let i = 0; i < scanned; i++) {
    r = await req(host, path, { cookies });
    const base = path.startsWith("/admin") ? "/admin/confirmar-link?" : "/ingresar/confirmar?";
    const at = r.location ? new URL(r.location, "http://x") : null;
    // Sin verificar: no abre la sesión del link ni cierra la que había (no borra cookies sb-).
    const touched = Object.entries(r.set).some(([k, v]) => k.startsWith("sb-") && (!v || !(k in cookies)));
    if (r.status !== 303 || !at || !(at.pathname + at.search).startsWith(base) || touched)
      throw new Error(`abrir ${path} tenía que mostrar la pantalla «Confirmar» sin verificar (${r.status} ${r.location})`);
  }
  const screen = new URL(r.location, "http://x");
  const sr = await submit(host, screen.pathname + screen.search, 'name="token_hash"', {}, cookies);
  return { status: sr.status, location: sr.location, cookies: apply(cookies, sr.set) };
}

await clearThrottle();
const tag = Math.random().toString(36).slice(2, 8);
const EMAIL = `mail-${tag}@e2e.test`;
const PASS1 = "Primera-clave-segura";
const PASS2 = "Segunda-clave-segura";

// ---------------------------------------------------------------------
// 1) Pantalla de ingreso: Google arriba y «o con tu email»
// ---------------------------------------------------------------------
let r = await req(F, "/ingresar");
const html = strip(r.html);
ok(r.status === 200 && html.indexOf("Continuar con Google") < html.indexOf("o con tu email") && html.includes('name="password"'),
  "ingresar: Google arriba y, abajo, «o con tu email»");
ok(html.includes("Olvidé mi contraseña") && html.includes("Creala con tu email"), "ingresar: olvidé mi contraseña y crear cuenta");

// ---------------------------------------------------------------------
// 2) Registro: validaciones, «ya tenés cuenta» y el envío del email
// ---------------------------------------------------------------------
// Sprint 10: el registro pide aceptar los términos y la privacidad (casilla obligatoria).
const reg = (fields) => submit(F, "/ingresar/registro", 'name="full_name"', { accept_legal: "on", ...fields }, {});
r = await reg({ full_name: "Prueba Mail", email: EMAIL, phone: "", password: PASS1 });
ok(strip(r.html).includes("Ingresá tu WhatsApp"), "registro: el WhatsApp es obligatorio");
r = await reg({ full_name: "Prueba Mail", email: EMAIL, phone: "11 5000-1234", password: "corta" });
ok(strip(r.html).includes("al menos 10 caracteres"), "registro: contraseña de al menos 10 caracteres");
r = await reg({ full_name: "Prueba Mail", email: EMAIL, phone: "11 5000-1234", password: PASS1, accept_legal: "" });
ok(strip(r.html).includes("tenés que aceptar los términos y la política de privacidad"), "registro: sin aceptar los términos no se crea la cuenta");
r = await req(F, "/ingresar/registro");
ok(r.html.includes('href="/terminos"') && r.html.includes('href="/privacidad"'), "registro: links a los términos y la privacidad");
r = await reg({ full_name: "Otra Persona", email: "cliente01@e2e.test", phone: "11 5000-1234", password: PASS1 });
ok(strip(r.html).includes("Ya tenés una cuenta de NAVA con cliente01@e2e.test") && strip(r.html).includes("Iniciar sesión")
   && !strip(r.html).includes("Barbería Lavalle ·"), "registro con un email que ya tiene cuenta: lo dice y guía a iniciar sesión, sin datos de la cuenta");
r = await reg({ full_name: "Prueba Mail", email: EMAIL, phone: "11 5000-1234", password: PASS1 });
// En desarrollo el SMTP de Supabase no envía a direcciones de prueba y tiene un tope de pocos
// emails por hora: cualquiera de estas tres respuestas es correcta (y siempre en castellano).
ok(["No pudimos enviarte el email de confirmación", "Te enviamos un email", "Se enviaron demasiados emails"]
  .some((t) => strip(r.html).includes(t)),
  "registro de una cuenta nueva: pide confirmar el email (o explica por qué no pudo enviarlo)");
await clearThrottle();

// La cuenta nueva, como la crea el registro (con nombre y WhatsApp), sin confirmar. En el Supabase local
// el registro ya la creó (el email sale a Mailpit); si el envío falló, se crea acá igual que el registro.
const existing = (await admin.auth.admin.listUsers({ perPage: 1000 })).data.users.find((u) => u.email === EMAIL);
const { data: created, error: cErr } = existing
  ? { data: { user: existing }, error: null }
  : await admin.auth.admin.createUser({
    email: EMAIL, password: PASS1, email_confirm: false, user_metadata: { full_name: "Prueba Mail", phone: "11 5000-1234" },
  });
ok(!cErr && created.user && !created.user.email_confirmed_at, "cuenta nueva sin confirmar");

// ---------------------------------------------------------------------
// 3) Sin confirmar no entra; con el link del email, entra y tiene su ficha
// ---------------------------------------------------------------------
const signIn = (host, email, password, cookies = {}) => submit(host, "/ingresar", 'name="password"', { email, password }, cookies);
r = await signIn(F, EMAIL, PASS1);
ok(strip(r.html).includes("Todavía no confirmaste tu email") && strip(r.html).includes("Reenviar el email de confirmación"),
  "sin confirmar: no entra, lo dice y ofrece reenviar el email");
// Caso 2: links con error → pantalla clara con «Reenviarme el link», nunca sigue de largo.
r = await req(F, "/auth/confirm?next=%2Fmi-ficha&token_hash=no-existe-este-token&type=signup");
ok(r.status === 303 && new URL(r.location ?? "/", "http://x").pathname === "/ingresar/confirmar", "link con token_hash: abrirlo solo muestra el botón «Confirmar»");
r = await req(F, new URL(r.location, "http://x").pathname + new URL(r.location, "http://x").search);
ok(strip(r.html).includes("Confirmar mi cuenta") && strip(r.html).includes('name="token_hash"'), "pantalla «Confirmar»: botón «Confirmar mi cuenta»");
r = await pressConfirm(F, "/auth/confirm?next=%2Fmi-ficha&token_hash=no-existe-este-token&type=signup");
ok(r.location?.endsWith("/ingresar/link?tipo=signup&motivo=otp_expired"), "link inválido: al tocar el botón va a la pantalla del link, no a «Mis datos»");
r = await req(F, "/ingresar/link?tipo=signup&motivo=otp_expired");
ok(strip(r.html).includes("El link de confirmación no sirve") && strip(r.html).includes("venció o ya se usó")
   && strip(r.html).includes("Reenviarme el link"), "pantalla del link vencido: mensaje claro y «Reenviarme el link»");
r = await submit(F, "/ingresar/link?tipo=signup&motivo=otp_expired", 'name="tipo"', { email: EMAIL }, {});
ok(strip(r.html).includes("te enviamos un link nuevo"), "«Reenviarme el link» (confirmación): respuesta que no revela si el email existe");
r = await submit(F, "/ingresar/link?tipo=recovery&motivo=otp_expired", 'name="tipo"', { email: EMAIL }, {});
ok(strip(r.html).includes("te enviamos un link nuevo"), "«Reenviarme el link» (contraseña): igual");
await clearThrottle();
// Link por defecto de Supabase (?code=…), el que sale hasta poder cargar las plantillas.
const storageKey = `sb-${new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0]}-auth-token`;
const verifierCookie = { [`${storageKey}-code-verifier`]: "base64-" + Buffer.from(JSON.stringify("v".repeat(56))).toString("base64url") };
let jar = await login(F, "dueno@barberialavalle.test");
r = await req(F, "/auth/confirm?next=%2Fmi-ficha&code=codigo-de-otro-navegador", { cookies: jar });
ok(r.location?.endsWith("/ingresar/link?tipo=signup&motivo=otro_navegador") && Object.keys(apply(jar, r.set)).length === 0,
  "link viejo abierto en otro navegador (sin verificador): pantalla del link y sin la sesión que había");
r = await req(F, "/ingresar/link?tipo=signup&motivo=otro_navegador");
ok(strip(r.html).includes("Tu email ya quedó confirmado") && strip(r.html).includes(">Ingresar<") && strip(r.html).includes("Reenviarme el link"),
  "link viejo en otro navegador: dice que la cuenta quedó confirmada y ofrece ingresar");
jar = { ...(await login(F, "dueno@barberialavalle.test")), ...verifierCookie };
r = await req(F, "/auth/confirm?next=%2Fmi-ficha&code=00000000-0000-4000-a000-000000000000", { cookies: jar });
ok(r.location?.includes("/ingresar/link?tipo=signup") && !r.location.includes("otro_navegador"),
  "link viejo en el mismo navegador: el verificador llega al canje aunque hubiera otra sesión (no se borra antes)");
r = await req(F, "/ingresar/link?tipo=recovery&motivo=otro_navegador");
ok(strip(r.html).includes("abrilo en ese mismo navegador") && strip(r.html).includes("Reenviarme el link"),
  "link viejo de contraseña en otro navegador: pide uno nuevo");

// Caso 3: en ESTE navegador ya había otra sesión abierta (el dueño de la barbería).
const ownerJar = await login(F, "dueno@barberialavalle.test");
r = await req(F, "/mi-ficha?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired", { cookies: ownerJar });
ok(r.status === 303 && r.location?.endsWith("/auth/confirm?error_code=otp_expired"), "error de Supabase en la URL de «Mis datos»: no muestra la página, va a cerrar la sesión");
r = await req(F, new URL(r.location, "http://x").pathname + new URL(r.location, "http://x").search, { cookies: ownerJar });
const afterError = apply(ownerJar, r.set);
ok(r.location?.endsWith("/ingresar/link?tipo=signup&motivo=otp_expired") && Object.keys(afterError).length === 0,
  "link con error y otra sesión abierta: la cierra y muestra la pantalla del link");
r = await req(F, "/mi-ficha", { cookies: afterError });
ok(r.status !== 200 || !strip(r.html).includes("dueno@barberialavalle.test"), "después del link con error no se ve nada de la otra cuenta");

const staffJar = await login(F, "dueno@barberialavalle.test");
r = await pressConfirm(F, "/admin/auth/confirm?next=%2Fadmin%2Frestablecer&token_hash=no-existe-este-token&type=recovery", staffJar);
ok(r.location?.endsWith("/admin/login?error=link") && Object.keys(r.cookies).length === 0,
  "panel: link con error vuelve al login con el aviso y sin la sesión que había");

// Caso 1 + 3: el link de confirmación se abre en un navegador donde nunca se registró (sin el
// verificador del registro) y que tenía la sesión del dueño: entra con la cuenta del link.
const { data: link1 } = await admin.auth.admin.generateLink({ type: "signup", email: EMAIL, password: PASS1 });
const ownerJar2 = await login(F, "dueno@barberialavalle.test");
// El antivirus del correo lo abre 2 veces antes que ella: no lo gasta.
const confirmed = await pressConfirm(F, `/auth/confirm?next=%2Fmi-ficha&token_hash=${link1.properties.hashed_token}&type=signup`, ownerJar2, 3);
ok(confirmed.location?.endsWith("/mi-ficha") && Object.keys(confirmed.cookies).length > 0, "link de confirmación en otro navegador: abre la sesión y va a «Mis datos»");
r = await req(F, "/mi-ficha", { cookies: confirmed.cookies });
ok(strip(r.html).includes("Prueba Mail") && strip(r.html).includes("11 5000-1234") && !strip(r.html).includes("dueno@barberialavalle.test"),
  "entra con la cuenta del link (no la del dueño): ficha con el nombre y el WhatsApp del registro");
const again = await openEmailLink(F, link1.properties.hashed_token, "signup", "/mi-ficha", confirmed.cookies);
ok(again.location?.includes("/ingresar/link?tipo=signup") && Object.keys(again.cookies).length === 0,
  "el mismo link otra vez (ya usado): pantalla del link, sin sesión");

// ---------------------------------------------------------------------
// 4) Ingresar: contraseña incorrecta (genérica) y bloqueo por muchos intentos
// ---------------------------------------------------------------------
r = await signIn(F, EMAIL, "no-es-la-clave");
ok(strip(r.html).includes("Email o contraseña incorrectos") && strip(r.html).includes("Continuar con Google"),
  "contraseña incorrecta: mensaje genérico con la ayuda de Google");
r = await signIn(F, `nadie-${tag}@e2e.test`, "no-es-la-clave");
ok(strip(r.html).includes("Email o contraseña incorrectos"), "email sin cuenta: el mismo mensaje (no revela si existe)");
for (let i = 0; i < 3; i++) r = await signIn(F, EMAIL, "no-es-la-clave");
r = await signIn(F, EMAIL, "no-es-la-clave");
ok(strip(r.html).includes("Hubo demasiados intentos"), "5 contraseñas incorrectas: bloquea ese email un rato");
r = await signIn(F, EMAIL, PASS1);
ok(r.status === 200 && strip(r.html).includes("Hubo demasiados intentos"), "bloqueado: ni con la contraseña correcta entra hasta que pase la espera");
await clearThrottle();
r = await signIn(F, EMAIL, PASS1);
ok(r.status === 303 && r.location === "/mi-ficha" && Object.keys(r.set).some((k) => k.startsWith("sb-")), "pasada la espera: entra con email y contraseña");

// ---------------------------------------------------------------------
// 5) Olvidé mi contraseña → contraseña nueva → entra con la nueva
// ---------------------------------------------------------------------
r = await submit(F, "/ingresar/recuperar", 'name="email"', { email: EMAIL }, {});
ok(strip(r.html).includes("Si ese email tiene una cuenta, te enviamos un link"), "olvidé mi contraseña: respuesta que no revela si el email existe");
const { data: link2 } = await admin.auth.admin.generateLink({ type: "recovery", email: EMAIL });
const rec = await openEmailLink(F, link2.properties.hashed_token, "recovery", "/ingresar/nueva-clave");
ok(rec.location?.endsWith("/ingresar/nueva-clave"), "link de recuperación en otro navegador (sin cookies): va a «Contraseña nueva»");
r = await submit(F, "/ingresar/nueva-clave", 'name="confirm"', { password: PASS2, confirm: "otra-cosa-distinta" }, rec.cookies);
ok(strip(r.html).includes("Las contraseñas no coinciden"), "contraseña nueva: tienen que coincidir");
r = await submit(F, "/ingresar/nueva-clave", 'name="confirm"', { password: PASS2, confirm: PASS2 }, rec.cookies);
ok(r.status === 303 && r.location === "/mi-ficha?clave=1", "contraseña nueva guardada");
r = await signIn(F, EMAIL, PASS1);
ok(strip(r.html).includes("Email o contraseña incorrectos"), "la contraseña vieja ya no sirve");
r = await signIn(F, EMAIL, PASS2);
ok(r.status === 303, "entra con la contraseña nueva");
const sessionF = merge({}, r.set);
r = await req(F, "/mi-ficha?clave=1", { cookies: sessionF });
ok(strip(r.html).includes("Guardamos tu contraseña nueva"), "«Mis datos» confirma el cambio");

// ---------------------------------------------------------------------
// 6) La misma cuenta en otra barbería: su propia ficha, sin ver la de Lavalle
// ---------------------------------------------------------------------
await clearThrottle();
r = await signIn(E, EMAIL, PASS2);
ok(r.status === 303 && r.location === "/mi-ficha", "la misma cuenta entra en otra barbería");
const sessionE = merge({}, r.set);
r = await req(E, "/mi-ficha", { cookies: sessionE });
ok(strip(r.html).includes("Prueba Mail") && !strip(r.html).includes("Lavalle"), "otra barbería: su ficha, sin datos de Lavalle");
const owner = await supabaseAs("dueno@barberialavalle.test");
const ownerB = await supabaseAs("duena@estudioprueba.test");
const inF = (await owner.from("client_profiles").select("id").eq("tenant_id", FRESAS_ID).eq("email", EMAIL)).data ?? [];
const inBseenByB = (await ownerB.from("client_profiles").select("id, tenant_id").eq("email", EMAIL)).data ?? [];
ok(inF.length === 1 && inBseenByB.length === 1 && inBseenByB[0].tenant_id !== FRESAS_ID,
  "una ficha por barbería, y cada barbería ve solo la suya");

await clearThrottle();
done();
