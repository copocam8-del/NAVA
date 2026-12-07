// Desarrollo LOCAL: levanta Docker y un Supabase local, aplica las migraciones del repo, carga el seed con
// las cuentas de prueba, guarda los secretos del Vault y arma el .env.local apuntando a 127.0.0.1.
// NUNCA toca producción: no usa --remote ni el proyecto linkeado, y se niega si algo apunta a supabase.co
// o al pooler.
//
// Uso: node scripts/dev-local.mjs            levantar / poner al día (se puede repetir)
//      node scripts/dev-local.mjs --reset    borrar la base local y empezar de cero
//      node scripts/dev-local.mjs --stop     apagar el Supabase local y Docker
//
// El proyecto local vive en .supabase-local/ (no se sube al repo). Con la app compilada y `npx next start
// -p 3000` en otra terminal, `npm run e2e` corre contra esta base.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CLI = "supabase@3.5.0";
const WORKDIR = ".supabase-local";
const PROJECT = "nava-local";
const DB_CONTAINER = `supabase_db_${PROJECT}`;
const win = process.platform === "win32";
const args = new Set(process.argv.slice(2));

const log = (m) => console.log(`· ${m}`);
function run(cmd, a, opts = {}) {
  const r = spawnSync(cmd, a, { stdio: opts.capture ? ["ignore", "pipe", "pipe"] : "inherit", shell: win, encoding: "utf8", ...opts });
  if (r.status !== 0 && !opts.allowFail) {
    if (opts.capture) process.stderr.write((r.stdout ?? "") + (r.stderr ?? ""));
    throw new Error(`Falló: ${cmd} ${a.join(" ")}`);
  }
  return r;
}
const supabase = (a, opts) => run("npx", ["-y", CLI, ...a, "--workdir", WORKDIR], opts);
/** Nada de producción: ni la nube de Supabase ni el pooler. */
function assertLocal(what, value) {
  if (/supabase\.co|pooler\.supabase|supabase\.com/i.test(value) || !/127\.0\.0\.1|localhost/.test(value)) {
    throw new Error(`${what} no es local (${value.replace(/\/\/[^@]*@/, "//***@")}): dev-local.mjs solo trabaja con el Supabase local.`);
  }
}
/** psql dentro del contenedor de la base local (no hace falta PostgreSQL instalado). */
function psql(sql) {
  const r = spawnSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-X"],
    { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  if (r.status !== 0) { process.stderr.write(r.stderr); throw new Error("Falló SQL en la base local"); }
  return r.stdout;
}

function dockerUp() {
  if (spawnSync("docker", ["info"], { stdio: "ignore", shell: win }).status === 0) return;
  log("Prendo Docker…");
  if (win) spawnSync("powershell", ["-NoProfile", "-Command", "Start-Process 'C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe'"], { stdio: "ignore" });
  else if (process.platform === "darwin") spawnSync("open", ["-a", "Docker"], { stdio: "ignore" });
  for (let i = 0; i < 90; i++) {
    if (spawnSync("docker", ["info"], { stdio: "ignore", shell: win }).status === 0) return;
    execFileSync(process.execPath, ["-e", "setTimeout(()=>{},4000)"]);
  }
  throw new Error("Docker no arrancó. Abrí Docker Desktop y volvé a correr el script.");
}

function stop() {
  if (existsSync(WORKDIR)) supabase(["stop"], { allowFail: true });
  if (win) {
    log("Apago Docker…");
    spawnSync("powershell", ["-NoProfile", "-Command",
      "Get-Process -Name 'Docker Desktop','com.docker.backend','com.docker.build' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 3; wsl --shutdown"],
      { stdio: "ignore" });
  }
  console.log("Supabase local y Docker apagados.");
}

/** Proyecto local: config generada por la CLI con lo que necesita NAVA (sin Studio ni servicios que no usa). */
function ensureProject() {
  if (!existsSync(join(WORKDIR, "supabase"))) {
    mkdirSync(WORKDIR, { recursive: true });
    supabase(["init", "--force"], { capture: true });
  }
  const file = readdirSync(join(WORKDIR, "supabase")).find((f) => /^config\.(jsonc|toml)$/.test(f));
  if (!file) throw new Error("La CLI no generó la configuración local");
  if (file.endsWith(".jsonc")) {
    const p = join(WORKDIR, "supabase", file);
    const cfg = JSON.parse(readFileSync(p, "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1"));
    cfg.project_id = PROJECT;
    cfg.db.seed.enabled = false;
    cfg.studio.enabled = false;
    cfg.realtime.enabled = false;
    cfg.edge_runtime.enabled = false;
    cfg.analytics.enabled = false;
    if (cfg.storage?.image_transformation) cfg.storage.image_transformation.enabled = false;
    if (cfg.storage?.vector) cfg.storage.vector.enabled = false;
    Object.assign(cfg.auth, {
      site_url: "http://localhost:3000",
      additional_redirect_urls: ["http://localhost:3000/**", "http://*.localhost:3000/**"],
      minimum_password_length: 10,
    });
    Object.assign(cfg.auth.rate_limit, { email_sent: 1000, sign_in_sign_ups: 1000, token_refresh: 1000, token_verifications: 1000 });
    Object.assign(cfg.auth.email, { enable_confirmations: true, max_frequency: "1s" });
    cfg.auth.mfa.totp = { enroll_enabled: true, verify_enabled: true };
    writeFileSync(p, JSON.stringify(cfg, null, 2) + "\n");
  }
  // Las migraciones del repo (siempre las de ahora).
  const dst = join(WORKDIR, "supabase", "migrations");
  rmSync(dst, { recursive: true, force: true });
  mkdirSync(dst, { recursive: true });
  for (const f of readdirSync("supabase/migrations")) if (f.endsWith(".sql")) copyFileSync(join("supabase/migrations", f), join(dst, f));
}

function readEnv(path) {
  if (!existsSync(path)) return {};
  return Object.fromEntries(readFileSync(path, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_0-9]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
}

if (args.has("--stop")) { stop(); process.exit(0); }

dockerUp();
ensureProject();
if (args.has("--reset")) {
  log("Borro la base local…");
  supabase(["stop", "--no-backup"], { allowFail: true });
}
log("Levanto el Supabase local (la primera vez descarga las imágenes)…");
supabase(["start", "-x", "studio,postgres-meta,realtime,edge-runtime,logflare,vector,imgproxy,supavisor"]);
log("Aplico las migraciones que falten…");
supabase(["migration", "up", "--include-all"]);

// Datos de conexión de la base local
const status = Object.fromEntries(supabase(["status", "-o", "env"], { capture: true }).stdout.split(/\r?\n/)
  .filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]));
const apiUrl = status.API_URL;
const publishable = status.PUBLISHABLE_KEY ?? status.ANON_KEY;
const secret = status.SECRET_KEY ?? status.SERVICE_ROLE_KEY;
if (!apiUrl || !publishable || !secret) throw new Error("No pude leer los datos del Supabase local (supabase status)");
assertLocal("La API", apiUrl);

// .env.local de desarrollo (si había uno que no era local, se guarda aparte)
const prev = readEnv(".env.local");
const prevIsLocal = prev.NEXT_PUBLIC_SUPABASE_URL && /127\.0\.0\.1|localhost/.test(prev.NEXT_PUBLIC_SUPABASE_URL);
if (existsSync(".env.local") && !prevIsLocal) {
  const backup = existsSync(".env.local.anterior") ? `.env.local.anterior-${Date.now()}` : ".env.local.anterior";
  copyFileSync(".env.local", backup);
  log(`Tu .env.local anterior quedó en ${backup}`);
}
const keep = (k, make) => (prevIsLocal && prev[k] ? prev[k] : make());
const env = {
  NEXT_PUBLIC_SUPABASE_URL: apiUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishable,
  SUPABASE_SECRET_KEY: secret,
  NEXT_PUBLIC_ROOT_DOMAIN: "localhost:3000",
  SEED_PASSWORD: keep("SEED_PASSWORD", () => "Local-" + randomBytes(15).toString("base64url")),
  NEXT_PUBLIC_ENABLE_SIMULATED_PAYMENTS: "true",
  PAYMENTS_ENCRYPTION_KEY: keep("PAYMENTS_ENCRYPTION_KEY", () => randomBytes(32).toString("base64")),
  PAYMENTS_ENCRYPTION_KEY_VERSION: "1",
  CRON_SECRET: keep("CRON_SECRET", () => randomBytes(32).toString("base64url")),
  RECEIPT_SIGNING_KEY: keep("RECEIPT_SIGNING_KEY", () => randomBytes(32).toString("base64url")),
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
  RESEND_API_KEY: "re_local_prueba",
  EMAIL_FROM: "NAVA <turnos@cleo.test>",
  RESEND_API_BASE_URL: "http://localhost:4020",
};
for (const [k, v] of Object.entries(env)) if (/URL$/.test(k)) assertLocal(k, v);
writeFileSync(".env.local", "# Desarrollo LOCAL: lo arma scripts/dev-local.mjs. Nunca apunta a producción.\n" +
  Object.entries(env).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
log(".env.local apunta al Supabase local");

// Vault: lo que usan pg_cron/pg_net (llamar a la app) y la firma de comprobantes.
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
psql(`do $$ begin
  ${[["cleo_app_url", "http://host.docker.internal:3000"], ["cleo_cron_secret", env.CRON_SECRET], ["cleo_receipt_key", env.RECEIPT_SIGNING_KEY]]
    .map(([n, v]) => `if exists (select 1 from vault.secrets where name = ${lit(n)}) then
      perform vault.update_secret((select id from vault.secrets where name = ${lit(n)}), ${lit(v)});
    else perform vault.create_secret(${lit(v)}, ${lit(n)}); end if;`).join("\n  ")}
end $$;`);
log("Secretos del Vault cargados");

// Seed (idempotente) con la contraseña de las cuentas de prueba
run(process.execPath, ["scripts/seed-dev.mjs"], { shell: false });
// «Celulares» de prueba para los dos pasos (la base local es nueva: se registran de nuevo)
run(process.execPath, ["scripts/e2e-mfa-setup.mjs", "--reset"], { shell: false });

console.log(`
Listo: Supabase local en ${apiUrl} con migraciones y datos de prueba.
  App:   npm run dev   (o npm run build && npx next start -p 3000)  →  http://lavalle.localhost:3000
  e2e:   con la app en el puerto 3000, npm run e2e
  Apagar: node scripts/dev-local.mjs --stop`);
