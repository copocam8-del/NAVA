// Registra un «celular» (factor TOTP) para cada cuenta de prueba que necesita los dos pasos
// (dueños, encargado y NAVA Admin del seed) en el Supabase de DESARROLLO, y guarda las claves en
// .e2e-totp.json (no se sube al repo). Los e2e calculan el código con esas claves.
//
// Uso: node scripts/e2e-mfa-setup.mjs           (solo las cuentas que no tienen clave guardada)
//      node scripts/e2e-mfa-setup.mjs --reset   (vuelve a registrar todas)
//      node scripts/e2e-mfa-setup.mjs --uri     (muestra los links otpauth:// para cargarlos en
//                                                 una app de códigos y entrar a mano en desarrollo)
//
// Si la cuenta tenía factores que no están en el archivo, los borra con la API de administración
// (clave de servidor de DESARROLLO) y registra uno nuevo con su contraseña de prueba.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { envLocal, PASS } from "./e2e-lib.mjs";
import { totp } from "./totp.mjs";

export const MFA_FILE = ".e2e-totp.json";
export const MFA_ACCOUNTS = [
  "admin@cleo.test", "dueno@barberialavalle.test", "encargado@barberialavalle.test", "duena@estudioprueba.test",
];

const env = envLocal();
const reset = process.argv.includes("--reset");
const saved = existsSync(MFA_FILE) && !reset ? JSON.parse(readFileSync(MFA_FILE, "utf8")) : {};
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const { data: users } = await admin.auth.admin.listUsers({ perPage: 1000 });

for (const email of MFA_ACCOUNTS) {
  const user = users.users.find((u) => u.email === email);
  if (!user) { console.log(`FALTA  ${email} (aplicá el seed)`); continue; }
  const { data: list } = await admin.auth.admin.mfa.listFactors({ userId: user.id });
  const factors = list?.factors ?? [];
  const known = saved[email];
  if (known && factors.some((f) => f.id === known.factorId && f.status === "verified")) { console.log(`ok    ${email} (ya estaba)`); continue; }
  for (const f of factors) await admin.auth.admin.mfa.deleteFactor({ userId: user.id, id: f.id });

  const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { error: loginError } = await sb.auth.signInWithPassword({ email, password: PASS });
  if (loginError) { console.log(`FALLA  ${email}: ${loginError.message}`); continue; }
  const { data: enrolled, error } = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: "e2e", issuer: "NAVA dev" });
  if (error) { console.log(`FALLA  ${email}: ${error.message}`); continue; }
  const { error: vErr } = await sb.auth.mfa.challengeAndVerify({ factorId: enrolled.id, code: totp(enrolled.totp.secret) });
  if (vErr) { console.log(`FALLA  ${email}: ${vErr.message}`); continue; }
  saved[email] = { factorId: enrolled.id, secret: enrolled.totp.secret };
  console.log(`ok    ${email} (registrado)`);
}
writeFileSync(MFA_FILE, JSON.stringify(saved, null, 2));
if (process.argv.includes("--uri")) {
  for (const [email, { secret }] of Object.entries(saved)) {
    console.log(`${email}: otpauth://totp/Cleo%20dev:${encodeURIComponent(email)}?secret=${secret}&issuer=NAVA%20dev`);
  }
}
