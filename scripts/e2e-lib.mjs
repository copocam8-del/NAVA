// Helpers comunes de los E2E (contra la app en localhost:3000 y Supabase de DESARROLLO).
import http from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { totp } from "./totp.mjs";

/** Variables de .env.local (los e2e corren contra el Supabase de desarrollo). */
export function envLocal() {
  return Object.fromEntries(readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => /^[A-Z_0-9]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
}
/** Contraseña de las cuentas de prueba del seed (SEED_PASSWORD en .env.local; nunca en el repo). */
export const PASS = process.env.SEED_PASSWORD ?? envLocal().SEED_PASSWORD ?? "";
if (PASS.length < 16) throw new Error("Falta SEED_PASSWORD (16+ caracteres) en .env.local: ver README, «Usuarias de prueba».");
// Puerto del dominio raíz con el que se compiló la app (NEXT_PUBLIC_ROOT_DOMAIN); E2E_PORT es
// el puerto donde escucha. Normalmente los dos son 3000.
const ROOT_PORT = process.env.E2E_ROOT_PORT ?? "3000";
export const F = `lavalle.localhost:${ROOT_PORT}`;
export const E = `estudio-prueba.localhost:${ROOT_PORT}`;
export const FRESAS_ID = "10000000-0000-4000-a000-000000000001";
// IP de mentira por corrida (Sprint 10): el límite por IP no se acumula entre corridas de los e2e.
// En producción el proxy de Render agrega la IP real a la derecha, así que esto no sirve para engañarlo.
// Captcha (Sprint 10): los formularios llevan el token de prueba de Turnstile (en desarrollo
// Supabase no exige captcha, pero la app sí pide que venga cuando hay clave del sitio).
export const CAPTCHA_TEST_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";
export const E2E_IP = `198.51.100.${1 + Math.floor(Math.random() * 250)}`;

let fails = 0;
export const ok = (cond, msg) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) fails++; };
export const done = () => { console.log(fails ? `\n${fails} FALLARON` : "\nTodo ok"); process.exit(fails ? 1 : 0); };

/** Request con Host propio (fetch de Node ignora el header Host). */
export async function req(host, path, { method = "GET", body, cookies = {}, captcha = true } = {}) {
  if (body instanceof FormData && captcha && !body.has("captcha_token")) body.set("captcha_token", CAPTCHA_TEST_TOKEN);
  const headers = { host, "x-forwarded-for": E2E_IP };
  const c = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
  if (c) headers.cookie = c;
  let payload;
  if (body) {
    const r = new Request("http://x/", { method: "POST", body });
    payload = Buffer.from(await r.arrayBuffer());
    headers["content-type"] = r.headers.get("content-type");
    headers["content-length"] = payload.length;
    headers.origin = `http://${host}`;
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

/** Inputs ocultos del <form> que contiene `marker` (incluye los ids de la Server Action). */
export function formFields(html, marker) {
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


// ---------------------------------------------------------------------------------------------
// Dos pasos (Sprint 10): dueños, encargado y NAVA Admin del seed tienen un «celular» registrado
// por scripts/e2e-mfa-setup.mjs; la clave queda en .e2e-totp.json (no se sube al repo).
// ---------------------------------------------------------------------------------------------
let mfaSecrets = null;
export function mfaSecret(email) {
  if (mfaSecrets === null) mfaSecrets = existsSync(".e2e-totp.json") ? JSON.parse(readFileSync(".e2e-totp.json", "utf8")) : {};
  return mfaSecrets[email] ?? null;
}
const mergeCookies = (a, set) => Object.fromEntries(Object.entries({ ...a, ...set }).filter(([k, v]) => k.startsWith("sb-") && v));

/** Si la pantalla de los dos pasos pide el código, lo escribe; devuelve las cookies verificadas. */
export async function completeMfa(host, cookies, email, path = "/admin/dos-pasos") {
  const s = mfaSecret(email);
  if (!s) return cookies;
  const page = await req(host, path, { cookies });
  if (page.status !== 200 || !page.html.includes('name="code"')) return cookies;
  const fd = formFields(page.html, 'name="code"');
  fd.set("code", totp(s.secret));
  const r = await req(host, path, { method: "POST", body: fd, cookies });
  return mergeCookies(cookies, r.set);
}

/** Inicia sesión en el panel de una barbería (con el código de dos pasos si su rol lo pide) y devuelve las cookies. */
export async function login(host, email, next) {
  const page = await req(host, "/admin/login" + (next ? `?next=${encodeURIComponent(next)}` : ""));
  const fd = formFields(page.html, 'name="email"');
  fd.append("email", email); fd.append("password", PASS);
  const r = await req(host, "/admin/login", { method: "POST", body: fd });
  const cookies = Object.fromEntries(Object.entries(r.set).filter(([k, v]) => k.startsWith("sb-") && v));
  return completeMfa(host, cookies, email);
}

/** POST de un formulario de la página `path`, con campos propios. */
export async function submit(host, path, marker, fields, cookies, files = {}) {
  const page = await req(host, path, { cookies });
  const fd = formFields(page.html, marker);
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  for (const [k, f] of Object.entries(files)) fd.set(k, new Blob([f.bytes], { type: f.type }), f.name);
  return req(host, path, { method: "POST", body: fd, cookies });
}

/** Cliente de Supabase con la sesión de una usuaria del seed (respeta RLS). */
export async function supabaseAs(email) {
  const env = Object.fromEntries(readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  if (email) {
    await sb.auth.signInWithPassword({ email, password: PASS });
    // Dos pasos: la base exige la sesión verificada a dueños, encargados y NAVA Admin.
    const s = mfaSecret(email);
    if (s) {
      const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: s.factorId, code: totp(s.secret) });
      if (error) throw new Error(`Dos pasos de ${email}: ${error.message} (corré node scripts/e2e-mfa-setup.mjs)`);
    }
  }
  return sb;
}

/**
 * Caja (Sprint 8): lo cobrado en la barbería necesita la caja abierta. Si quedó abierta la de
 * un día anterior, la cierra (a ciegas, con nota) y abre la de hoy con lo que quedó.
 */
export async function ensureCashOpen(owner, tenant = FRESAS_ID) {
  const { data: st, error } = await owner.rpc("cash_status", { p_tenant: tenant });
  if (error) throw new Error(`cash_status: ${error.message}`);
  if (st.open && !st.open.stale) return st.open.id;
  if (st.open?.stale) {
    const counts = { cash: 0 };
    for (const e of st.expected ?? []) counts[e.method] = Math.max(0, Number(e.expected_minor));
    const { error: ce } = await owner.rpc("close_cash_session", { p_tenant: tenant, p_counts: counts, p_withdrawn: 0, p_note: "Cierre automático del e2e" });
    if (ce) throw new Error(`close_cash_session: ${ce.message}`);
  }
  const { data: again } = await owner.rpc("cash_status", { p_tenant: tenant });
  const { data: id, error: oe } = await owner.rpc("open_cash_session", { p_tenant: tenant, p_opening_cash: again.suggested_opening_minor, p_note: null });
  if (oe) throw new Error(`open_cash_session: ${oe.message}`);
  return id;
}
