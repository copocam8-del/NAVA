// Aplica supabase/seed.sql al Supabase LOCAL de desarrollo (el de scripts/dev-local.mjs), con la contraseña
// de las cuentas de prueba tomada de SEED_PASSWORD (.env.local). La contraseña nunca queda en el repo:
// viaja como parámetro de la sesión (`cleo.seed_password`).
//
// Uso: node scripts/seed-dev.mjs   (también con --local; lo llama dev-local.mjs)
// NUNCA en producción: este script solo habla con el contenedor de la base local (docker exec), y el seed
// además se niega a correr si la base está marcada como producción.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { envLocal } from "./e2e-lib.mjs";

const DB_CONTAINER = "supabase_db_nava-local";
const env = envLocal();
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(env.NEXT_PUBLIC_SUPABASE_URL ?? "")) {
  console.error("El .env.local no apunta al Supabase local: corré node scripts/dev-local.mjs. El seed nunca va a producción.");
  process.exit(1);
}
const pw = process.env.SEED_PASSWORD ?? env.SEED_PASSWORD ?? "";
if (pw.length < 16 || pw.includes("$seedpw$")) {
  console.error("Falta SEED_PASSWORD (16+ caracteres, sin «$seedpw$») en .env.local.");
  process.exit(1);
}
const sql = `select set_config('cleo.seed_password', $seedpw$${pw}$seedpw$, false);\n` + readFileSync("supabase/seed.sql", "utf8");
const r = spawnSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-X"],
  { input: sql, encoding: "utf8", stdio: ["pipe", "ignore", "pipe"] });
if (r.status !== 0) {
  process.stderr.write(r.stderr ?? "");
  console.error("No se pudo aplicar el seed (¿está levantado el Supabase local? node scripts/dev-local.mjs)");
  process.exit(1);
}
// Fotos de prueba de servicios y barberos (supabase/seed-fotos/, recortes de las referencias de NAVA):
// al bucket "catalog" del Storage LOCAL, en las rutas que les puso el seed.
const FOTOS = {
  "servicio-corte-clasico": "services/3f000000-0000-4000-a000-000000000001",
  "servicio-degradado": "services/3f000000-0000-4000-a000-000000000002",
  "servicio-barba": "services/3f000000-0000-4000-a000-000000000003",
  "servicio-combo": "services/3f000000-0000-4000-a000-000000000004",
  "barbero-mateo": "professionals/3f000000-0000-4000-a000-000000000011",
  "barbero-lucas": "professionals/3f000000-0000-4000-a000-000000000012",
};
const storage = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } }).storage.from("catalog");
for (const [file, path] of Object.entries(FOTOS)) {
  const { error } = await storage.upload(`10000000-0000-4000-a000-000000000001/${path}.webp`,
    readFileSync(`supabase/seed-fotos/${file}.webp`), { contentType: "image/webp", upsert: true });
  if (error) {
    console.error(`No se pudo subir la foto de prueba ${file}: ${error.message}`);
    process.exit(1);
  }
}
console.log("Seed aplicado en el Supabase local (con las fotos de prueba).");
