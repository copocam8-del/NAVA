// E2E: app instalable de cada barbería (manifest e íconos por host), contra la app en localhost:3000 y
// el Supabase LOCAL (node scripts/dev-local.mjs). También abre Chrome a 375 px y le pregunta si la app
// se puede instalar (Page.getInstallabilityErrors) en el sitio y en el panel.
import http from "node:http";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { openBrowser } from "./cdp-lib.mjs";
import { done, E, envLocal, F, ok, req } from "./e2e-lib.mjs";

const PRUEBA_ID = "10000000-0000-4000-a000-000000000002";
const env = envLocal();
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });

/** GET binario con Host propio. */
function getBytes(host, path) {
  return new Promise((resolve, reject) => {
    http.get({ host: "localhost", port: Number(process.env.E2E_PORT ?? 3000), path, headers: { host } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on("error", reject);
  });
}
const json = async (host, path) => {
  const r = await req(host, path);
  return { ...r, data: r.status === 200 ? JSON.parse(r.html) : null };
};

// 1) Sin marca propia: cada barbería, su nombre; colores e ícono de NAVA
const mf = await json(F, "/app/manifest");
const me = await json(E, "/app/manifest");
ok(mf.status === 200 && /application\/manifest\+json/.test(mf.headers["content-type"]), "lavalle: /app/manifest responde con el tipo de manifest");
ok(mf.data?.name === "Barbería Lavalle" && me.data?.name === "Barbería Prueba", "cada host, el nombre de SU barbería");
ok(mf.data?.display === "standalone" && mf.data?.start_url === "/" && mf.data?.theme_color === "#0c0c0b", "standalone, abre en / y con el color de NAVA");
ok(mf.data?.icons?.every((i) => i.src.startsWith("/app/icono/")) && mf.data.icons.map((i) => i.sizes).join() === "192x192,512x512", "íconos 192 y 512 del mismo origen");
ok(/default-src 'self'/.test(mf.headers["content-security-policy"] ?? "") && /manifest-src 'self'/.test(mf.headers["content-security-policy"]), "el manifest sale con la CSP (manifest-src 'self')");
const mp = await json(F, "/app/manifest-panel");
ok(mp.data?.start_url === "/admin" && mp.data?.scope === "/admin" && mp.data?.name === "Barbería Lavalle · Panel", "panel: su propia app que abre en /admin");

// Nada de otra barbería: la ruta interna no se puede pedir, ni desde otro host
ok((await req(F, "/sites/estudio-prueba/app/manifest")).status === 404, "la ruta interna de otra barbería da 404");
ok((await req("localhost:3000", "/app/manifest")).status === 404, "en el dominio raíz no hay manifest de ninguna barbería");
ok((await getBytes(F, "/app/icono/999")).status === 404 && (await getBytes(F, "/app/icono/0192")).status === 404, "tamaños inventados: 404");

for (const size of [180, 192, 512]) {
  const r = await getBytes(F, `/app/icono/${size}?v=x`);
  const meta = r.status === 200 ? await sharp(r.body).metadata() : {};
  ok(r.status === 200 && r.headers["content-type"] === "image/png" && meta.width === size && meta.height === size && !meta.hasAlpha,
    `ícono ${size}: PNG cuadrado y opaco`);
}

// Las páginas enlazan manifest, íconos y color
const home = (await req(F, "/")).html;
ok(home.includes('rel="manifest" href="/app/manifest"') && /rel="apple-touch-icon" href="\/app\/icono\/180\?v=[0-9a-f]{12}"/.test(home), "sitio: enlaza el manifest y el apple-touch-icon");
ok(/<meta name="theme-color" content="#0c0c0b"/.test(home), "sitio: color del tema");
const login = (await req(F, "/admin/login")).html;
ok(login.includes('rel="manifest" href="/app/manifest-panel"'), "panel (login): enlaza el manifest del panel");

// 2) Marca propia en Barbería Prueba. El ícono de la app es SU ícono (no el logo): con logo y sin ícono, va
//    el de NAVA; con ícono (no cuadrado), su ícono centrado sobre su color. Lavalle sigue con NAVA.
//    Y en las páginas se ve el logo O el nombre, nunca los dos.
const before = (await db.from("tenant_settings").select("brand").eq("tenant_id", PRUEBA_ID).single()).data.brand;
const logoPath = `${PRUEBA_ID}/logo-${crypto.randomUUID()}.webp`;
const iconPath = `${PRUEBA_ID}/icon-${crypto.randomUUID()}.webp`;
const img = (w, h, c) => sharp({ create: { width: w, height: h, channels: 4, background: { ...c, alpha: 1 } } }).webp().toBuffer();
const pink = { r: 240, g: 166, b: 196 };
const upLogo = await db.storage.from("brand").upload(logoPath, await img(900, 300, { r: 40, g: 200, b: 90 }), { contentType: "image/webp" });
const upIcon = await db.storage.from("brand").upload(iconPath, await img(900, 300, pink), { contentType: "image/webp" });
ok(!upLogo.error && !upIcon.error, "se suben un logo y un ícono de prueba al Storage de Barbería Prueba");
const base = { enabled: true, primary: "#f0a6c4", background: "#1a1014", logo_path: logoPath };
const setBrand = async (brand) => !(await db.from("tenant_settings").update({ brand }).eq("tenant_id", PRUEBA_ID)).error;
const icon512 = async (host) => {
  const m = await json(host, "/app/manifest");
  const r = await getBytes(host, m.data.icons[1].src);
  const { data, info } = await sharp(r.body).raw().toBuffer({ resolveWithObject: true });
  const px = (x, y) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
  return { m: m.data, body: r.body, info, px };
};
const cleo512 = (await getBytes(F, "/app/icono/512?v=cleo")).body;
const brandImgs = (html) => [...html.matchAll(/<img[^>]*data-brand-text[^>]*>/g)].map((x) => x[0]);
try {
  // Logo cargado, sin ícono: la app usa el de NAVA (el logo NO es el ícono)
  ok(await setBrand(base), "marca propia activada con logo y sin ícono");
  const a = await icon512(E);
  ok(a.m.theme_color === "#1a1014" && a.m.background_color === "#1a1014", "con marca propia: colores de la barbería");
  ok(a.px(0, 0).join() === "26,16,20" && a.px(256, 256)[1] <= a.px(256, 256)[0], "sin ícono cargado: el de NAVA sobre su color (no el logo verde)");

  // Con «Logo» (lo de siempre si hay logo): se ve el logo y NO el nombre
  const homeLogo = (await req(E, "/")).html;
  ok(brandImgs(homeLogo).length > 0 && brandImgs(homeLogo).every((t) => t.includes(logoPath)), "«Logo»: el sitio muestra su logo");
  ok(!/<span[^>]*data-brand-name[^>]*>Barbería Prueba<\/span>/.test(homeLogo) && /by/.test(homeLogo), "«Logo»: sin el nombre en letra grande, con «by NAVA»");

  // Con «Nombre»: el nombre y NO el logo
  ok(await setBrand({ ...base, show: "name" }), "«Qué se muestra» = Nombre");
  const homeName = (await req(E, "/")).html;
  ok(brandImgs(homeName).length === 0 && !homeName.includes(logoPath), "«Nombre»: no aparece el logo");
  ok(/<span[^>]*data-brand-name[^>]*>Barbería Prueba<\/span>/.test(homeName), "«Nombre»: el nombre en letra grande");
  ok(brandImgs((await req(E, "/admin/login")).html).length === 0, "«Nombre»: tampoco en el login del panel");

  // «Logo» sin logo: la base no deja guardar
  const noLogo = { ...base, logo_path: undefined };
  ok((await db.from("tenant_settings").update({ brand: { ...noLogo, show: "logo" } }).eq("tenant_id", PRUEBA_ID)).error?.message.includes("no hay ningún logo"),
    "«Logo» sin logo cargado: la base no deja guardar");

  // Con ícono: el ícono de la app es ese, sobre su color
  ok(await setBrand({ ...base, show: "name", icon_path: iconPath }), "ícono de la app cargado");
  const b = await icon512(E);
  ok(b.info.width === 512 && b.px(0, 0).join() === "26,16,20" && b.px(256, 256)[0] > 200, "ícono 512: su ícono centrado sobre su color");
  ok(b.m.icons[1].src !== a.m.icons[1].src, "la dirección del ícono cambia al cargarlo (el celular no se queda con el viejo)");
  const apple = await getBytes(E, (await req(E, "/")).html.match(/rel="apple-touch-icon" href="([^"]+)"/)?.[1].replace(/&amp;/g, "&") ?? "/x");
  ok(apple.status === 200 && (await sharp(apple.body).metadata()).width === 180, "apple-touch-icon 180 con su ícono");
  const fresasIcon = await getBytes(F, b.m.icons[1].src);
  ok(fresasIcon.body.equals(cleo512) && !fresasIcon.body.equals(b.body), "la misma dirección en Lavalle da el ícono de Lavalle (NAVA), nunca el de otro");
  ok(/<meta name="theme-color" content="#1a1014"/.test((await req(E, "/")).html), "sitio con marca propia: color del tema de la barbería");

  // Marca propia apagada: NAVA, aunque tenga ícono
  ok(await setBrand({ ...base, enabled: false, icon_path: iconPath }), "marca propia apagada (con ícono cargado)");
  ok((await icon512(E)).body.equals(cleo512), "marca apagada: el ícono de NAVA");
} finally {
  await db.from("tenant_settings").update({ brand: before }).eq("tenant_id", PRUEBA_ID);
  await db.storage.from("brand").remove([logoPath, iconPath]);
}

// 3) Chrome a 375 px: lee el manifest y la app se puede instalar (sitio y panel)
const b = await openBrowser(9420);
try {
  for (const [name, path, manifest] of [["sitio", "/", "/app/manifest"], ["panel", "/admin/login", "/app/manifest-panel"]]) {
    await b.open(`http://${F}${path}`, 375);
    const m = await b.send("Page.getAppManifest");
    ok(m.url.endsWith(manifest) && m.errors.length === 0, `Chrome (${name}): lee ${manifest} sin errores`);
    const inst = await b.send("Page.getInstallabilityErrors");
    const errs = inst.installabilityErrors.map((e) => e.errorId);
    ok(errs.length === 0, `Chrome (${name}, 375 px): se puede instalar${errs.length ? ` (${errs.join(", ")})` : ""}`);
    const overflow = await b.evaluate("document.documentElement.scrollWidth > window.innerWidth");
    ok(!overflow, `${name} a 375 px: sin desplazamiento lateral`);
  }
} finally {
  b.close();
}

done();
