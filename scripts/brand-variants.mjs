// Marcas de prueba para los controles visuales (mobile-check, decor-check): pone a Lavalle, en el Supabase
// LOCAL, con cada variante de marca y al final deja la marca como estaba (y borra los archivos de prueba).
//
//   cleo     sin marca propia (como el seed)
//   nombre   marca propia, «Qué se muestra» = Nombre, sin ícono de la app
//   logo     marca propia, «Qué se muestra» = Logo (un logo ancho), con ícono de la app y una foto de portada
//            clara con franjas (el peor caso para el contraste del logo en la bienvenida)
//
// Cuáles: MARCAS="cleo nombre logo" (por defecto, las tres). NUNCA en producción: se niega si el
// .env.local no apunta a 127.0.0.1 / localhost.
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { envLocal, FRESAS_ID } from "./e2e-lib.mjs";

export const BRAND_VARIANTS = ["cleo", "nombre", "logo"];

/** Corre `fn(variante)` con Lavalle en cada marca de MARCAS y restaura la marca original. */
export async function forEachBrand(fn) {
  const wanted = (process.env.MARCAS ?? BRAND_VARIANTS.join(" ")).split(/\s+/).filter(Boolean);
  const unknown = wanted.filter((v) => !BRAND_VARIANTS.includes(v));
  if (unknown.length) throw new Error(`MARCAS: no conozco ${unknown.join(", ")} (son ${BRAND_VARIANTS.join(", ")})`);

  const env = envLocal();
  if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(env.NEXT_PUBLIC_SUPABASE_URL ?? "")) {
    throw new Error("El .env.local no apunta al Supabase local (node scripts/dev-local.mjs): las marcas de prueba nunca van a producción.");
  }
  const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
  const before = (await db.from("tenant_settings").select("brand").eq("tenant_id", FRESAS_ID).single()).data.brand;

  // Logo ancho (como muchos logos reales) e ícono cuadrado, en la carpeta de Lavalle.
  const logoPath = `${FRESAS_ID}/logo-${crypto.randomUUID()}.webp`;
  const iconPath = `${FRESAS_ID}/icon-${crypto.randomUUID()}.webp`;
  const coverPath = `${FRESAS_ID}/cover-${crypto.randomUUID()}.webp`;
  const svg = (w, h, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`);
  const logo = await sharp(svg(900, 300, `<rect x="10" y="40" width="880" height="220" rx="110" fill="#f0a6c4"/><circle cx="150" cy="150" r="80" fill="#1a1014"/>`)).webp().toBuffer();
  const icon = await sharp(svg(512, 512, `<rect width="512" height="512" fill="#f0a6c4"/><circle cx="256" cy="256" r="150" fill="#1a1014"/>`)).webp().toBuffer();
  const stripes = Array.from({ length: 12 }, (_, i) => `<path d="M0 ${i * 160} L900 ${i * 160 - 520} L900 ${i * 160 - 440} L0 ${i * 160 + 80}Z" fill="#f3e3d0"/>`).join("");
  const cover = await sharp(svg(900, 1600, `<rect width="900" height="1600" fill="#7a5a43"/>${stripes}`)).webp().toBuffer();
  const files = [];
  const restore = async () => {
    await db.from("tenant_settings").update({ brand: before }).eq("tenant_id", FRESAS_ID);
    if (files.length) await db.storage.from("brand").remove(files);
  };
  const onSignal = () => restore().finally(() => process.exit(130));
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  const colors = { enabled: true, primary: "#f0a6c4", accent: "#e7b75f", background: "#1a1014" };
  const brands = {
    cleo: {},
    nombre: { ...colors, show: "name" },
    logo: { ...colors, show: "logo", logo_path: logoPath, icon_path: iconPath, cover_path: coverPath },
  };
  let failures = 0;
  try {
    if (wanted.includes("logo")) {
      for (const [path, bytes] of [[logoPath, logo], [iconPath, icon], [coverPath, cover]]) {
        const { error } = await db.storage.from("brand").upload(path, bytes, { contentType: "image/webp" });
        if (error) throw new Error(`No pude subir ${path}: ${error.message}`);
        files.push(path);
      }
    }
    for (const v of wanted) {
      const { error } = await db.from("tenant_settings").update({ brand: brands[v] }).eq("tenant_id", FRESAS_ID);
      if (error) throw new Error(`No pude poner la marca «${v}»: ${error.message}`);
      console.log(`\n=== Marca: ${v} ===`);
      failures += (await fn(v)) ?? 0;
    }
  } finally {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    await restore();
  }
  return failures;
}
