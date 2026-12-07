// Chequeo de producción (Sprint 10 · §7, §8). Lo corre todos los días el workflow del backup
// (backup.yml, hoy en .github/workflows-deshabilitados/) y se puede correr a mano. Mira, con la clave de servidor:
//   - que la base esté marcada como producción (fila de app.environment_mark);
//   - que no existan funciones dev_*, cuentas de prueba ni barberías del seed;
//   - que las tareas de pg_cron no estén fallando y no haya avisos de Mercado Pago trabados.
// Si algo está mal, sale con error y (si hay TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID) avisa.
//
// Uso: SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SECRET_KEY=sb_secret_… node scripts/check-production.mjs
//      (--dev: contra el proyecto de desarrollo, solo para probar el script; ahí lo de prueba es normal)
const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
const dev = process.argv.includes("--dev");
if (!url || !key) { console.error("Faltan SUPABASE_URL y SUPABASE_SECRET_KEY."); process.exit(2); }

async function telegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return;
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chat, text }),
  }).catch(() => {});
}

async function main() {
  const res = await fetch(`${url.replace(/\/$/, "")}/rest/v1/rpc/svc_health`, {
    method: "POST",
    headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: "{}",
  });
  if (!res.ok) {
    const msg = `🚨 NAVA: el chequeo de producción no pudo hablar con la base (HTTP ${res.status}).`;
    console.error(msg); await telegram(msg); return 1;
  }
  const r = await res.json();
  const problems = [];
  const t = (s) => (s ? Date.parse(s) : 0);
  for (const j of r.cron ?? []) if (j.last_fail && t(j.last_fail) > t(j.last_ok)) problems.push(`la tarea ${j.job} está fallando`);
  if (r.stuck_notifications > 0) problems.push(`${r.stuck_notifications} avisos de Mercado Pago sin procesar`);
  const e = r.environment ?? {};
  if (!dev) {
    if (e.environment !== "production") problems.push("la base NO está marcada como producción");
    if ((e.dev_functions ?? []).length) problems.push(`funciones de desarrollo: ${e.dev_functions.join(", ")}`);
    if (e.test_accounts > 0) problems.push(`${e.test_accounts} cuentas de prueba`);
    if (e.seed_tenants > 0) problems.push("barberías del seed");
  }
  if (problems.length) {
    const msg = `🚨 NAVA producción: ${problems.join(" · ")}`;
    console.error(msg); await telegram(msg); return 1;
  }
  console.log(`ok  ${dev ? "desarrollo" : "producción"}: entorno=${e.environment}, funciones dev=${(e.dev_functions ?? []).length}, cuentas de prueba=${e.test_accounts}, tareas=${(r.cron ?? []).length}`);
  return 0;
}

// exitCode en vez de process.exit: en Windows, salir con un fetch abierto rompe libuv.
process.exitCode = await main();
