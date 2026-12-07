// Reinicio de la verificación en dos pasos (Sprint 10 · D4): para una persona que perdió TODOS
// sus celulares. Lo corre NAVA Admin (soporte) DESPUÉS de verificar su identidad (WhatsApp o
// videollamada). Borra sus celulares con la API de administración de Auth, cierra todas sus
// sesiones y deja el reinicio en la auditoría de cada barbería donde trabaja. La próxima vez que
// entre, el panel la obliga a registrar un celular nuevo.
//
// Uso (con las variables del entorno que corresponda, por ejemplo las de producción):
//   NEXT_PUBLIC_SUPABASE_URL=… SUPABASE_SECRET_KEY=… \
//     node scripts/reset-mfa.mjs <email> "<motivo>" "<quién lo hace>"
// Sin variables, usa las de .env.local (desarrollo).
import { existsSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const [email, reason, operator] = process.argv.slice(2);
if (!email || !reason || !operator) {
  console.error('Uso: node scripts/reset-mfa.mjs <email> "<motivo>" "<quién lo hace>"');
  process.exit(1);
}
const local = existsSync(".env.local")
  ? Object.fromEntries(readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => /^[A-Z_0-9]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]))
  : {};
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? local.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY ?? local.SUPABASE_SECRET_KEY;
if (!url || !key) { console.error("Faltan NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SECRET_KEY."); process.exit(1); }

const admin = createClient(url, key, { auth: { persistSession: false } });
let user = null;
for (let page = 1; !user && page < 50; page++) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
  if (error) { console.error("No pude listar las cuentas:", error.message); process.exit(1); }
  user = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase()) ?? null;
  if (data.users.length < 1000) break;
}
if (!user) { console.error("No hay ninguna cuenta con ese email."); process.exit(1); }

const { data: list } = await admin.auth.admin.mfa.listFactors({ userId: user.id });
for (const f of list?.factors ?? []) {
  const { error } = await admin.auth.admin.mfa.deleteFactor({ userId: user.id, id: f.id });
  if (error) { console.error("No pude borrar un celular:", error.message); process.exit(1); }
}
await admin.auth.admin.signOut?.(user.id).catch(() => {});
const { error: auditError } = await admin.rpc("svc_audit_mfa_reset", { p_user: user.id, p_reason: reason, p_operator: operator });
if (auditError) { console.error("Se borraron los celulares pero falló la auditoría:", auditError.message); process.exit(1); }
console.log(`Listo: ${email} no tiene celulares registrados. Al entrar va a tener que registrar uno nuevo.`);
