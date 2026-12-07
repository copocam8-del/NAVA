// Sprint 10 · §9: páginas legales y consentimiento para datos de salud, de punta a punta.
// Requiere `npm run build && npx next start -p 3000` contra el Supabase de DESARROLLO con el seed.
// Uso: node scripts/e2e-privacy.mjs
import { done, F, formFields, login, ok, req, submit, supabaseAs } from "./e2e-lib.mjs";

const strip = (h) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const CLIENT = "clienta03@e2e.test";
const ROOT = `localhost:${process.env.E2E_ROOT_PORT ?? "3000"}`;

// Páginas legales: en el sitio de NAVA y en el de cada barbería (con la barbería como responsable)
for (const [host, path, text] of [
  [ROOT, "/privacidad", "Política de privacidad"], [ROOT, "/terminos", "Términos y condiciones"], [ROOT, "/terminos-estudios", "Términos para barberías"],
  [F, "/privacidad", "Barbería Lavalle"], [F, "/terminos", "Términos y condiciones"],
]) {
  const r = await req(host, path);
  ok(r.status === 200 && strip(r.html).includes(text) && strip(r.html).includes("Borrador para revisión de un abogado"), `legal: ${host}${path}`);
}
ok(strip((await req(F, "/")).html).includes("Privacidad"), "legal: el sitio de la barbería tiene los links al pie");

// El cliente: ficha y sesión
const sbClient = await supabaseAs(CLIENT);
await sbClient.rpc("ensure_client_profile", { p_slug: "lavalle" });
await sbClient.rpc("revoke_health_consent", { p_slug: "lavalle" }); // por si quedó de otra corrida
const client = await login(F, CLIENT, "/admin/invitacion?token=x");
const owner = await login(F, "dueno@barberialavalle.test");
const sbOwner = await supabaseAs("dueno@barberialavalle.test");
const cpId = (await sbOwner.from("client_profiles").select("id").eq("email", CLIENT).maybeSingle()).data?.id;
ok(Boolean(cpId), "el cliente tiene ficha en Lavalle");

let r = await req(F, "/mi-ficha", { cookies: client });
ok(r.status === 200 && strip(r.html).includes("Alergias y cuidados de salud") && strip(r.html).includes("Dar mi autorización"),
  "Mis datos: ofrece dar la autorización para datos de salud");

// Sin consentimiento: el panel no deja cargar alergias y ofrece el consentimiento en papel
r = await req(F, `/admin/clientas/${cpId}`, { cookies: owner });
ok(strip(r.html).includes("todavía no dio su consentimiento") && !r.html.includes('name="allergies"') && r.html.includes('name="paper"'),
  "panel: sin consentimiento no hay campo de alergias y ofrece «firmó en papel»");

// El cliente da su autorización
r = await submit(F, "/mi-ficha", 'name="consent"', { consent: "on" }, client);
ok(strip(r.html).includes("la barbería puede guardar tus alergias"), "Mis datos: el cliente da su autorización");
r = await req(F, `/admin/clientas/${cpId}`, { cookies: owner });
ok(r.html.includes('name="allergies"') && strip(r.html).includes("dio su consentimiento online"), "panel: con el consentimiento aparece el campo y cómo se dio");
r = await submit(F, `/admin/clientas/${cpId}`, 'name="allergies"', { allergies: "Látex (e2e)", preferences: "", preferred_professional: "" }, owner);
r = await req(F, "/mi-ficha", { cookies: client });
ok(strip(r.html).includes("Látex (e2e)"), "Mis datos: el cliente ve lo que la barbería guardó");

// Retirarla borra las alergias
r = await submit(F, "/mi-ficha", "Retirar mi autorización", {}, client);
ok(strip(r.html).includes("retiraste tu autorización"), "Mis datos: el cliente retira la autorización");
const { data: prefs } = await sbOwner.from("client_preferences").select("allergies").eq("client_profile_id", cpId).maybeSingle();
ok(!prefs?.allergies, "retirada: las alergias quedan borradas");

// En papel
r = await submit(F, `/admin/clientas/${cpId}`, 'name="paper"', { paper: "on" }, owner);
ok(strip(r.html).includes("quedó registrado el consentimiento firmado"), "panel: registra el consentimiento firmado en papel");
r = await req(F, "/mi-ficha", { cookies: client });
ok(strip(r.html).includes("firmando en la barbería"), "Mis datos: el cliente ve que lo firmó en la barbería");
await sbClient.rpc("revoke_health_consent", { p_slug: "lavalle" });

// Términos aceptados al registrarse o al reservar; si faltan, Mis datos los pide
const { data: acc } = await sbClient.from("legal_acceptances").select("document");
const accepted = (acc ?? []).some((a) => a.document === "terms");
r = await req(F, "/mi-ficha", { cookies: client });
ok(accepted ? !strip(r.html).includes("Actualizamos los términos") : strip(r.html).includes("Actualizamos los términos"),
  "Mis datos: pide aceptar los términos solo si faltan");
if (!accepted) {
  r = await submit(F, "/mi-ficha", 'name="accept_legal"', { accept_legal: "on" }, client);
  ok(strip(r.html).includes("quedó registrado"), "Mis datos: acepta los términos");
}
const form = formFields((await req(F, "/mi-ficha", { cookies: client })).html, "Cerrar sesión");
ok(Boolean(form), "Mis datos: sigue funcionando");

done();
