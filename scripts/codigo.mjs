// Código de dos pasos del momento para entrar A MANO en desarrollo con las cuentas de prueba (panel y NAVA Admin),
// sin app autenticadora. Lee las claves de .e2e-totp.json (las registra scripts/e2e-mfa-setup.mjs; no se sube al
// repo). Solo sirve con el Supabase local: las cuentas de producción usan su propio celular.
//
// Uso: node scripts/codigo.mjs                 (todas las cuentas)
//      node scripts/codigo.mjs dueno           (las que contienen «dueno»)
import { existsSync, readFileSync } from "node:fs";
import { totp } from "./totp.mjs";

const FILE = ".e2e-totp.json";
if (!existsSync(FILE)) {
  console.log("No hay claves de dos pasos. Corré primero: node scripts/dev-local.mjs (o node scripts/e2e-mfa-setup.mjs)");
  process.exit(1);
}
const filter = (process.argv[2] ?? "").toLowerCase();
const saved = JSON.parse(readFileSync(FILE, "utf8"));
const left = 30 - (Math.floor(Date.now() / 1000) % 30);
const rows = Object.entries(saved).filter(([email]) => email.toLowerCase().includes(filter));
if (rows.length === 0) {
  console.log(`Ninguna cuenta contiene «${filter}». Hay: ${Object.keys(saved).join(", ")}`);
  process.exit(1);
}
for (const [email, { secret }] of rows) console.log(`${totp(secret)}  ${email}`);
console.log(`(vale ${left} s más; si no llegás, volvé a correrlo)`);
