// Control de la decoración debajo de los textos (CLAUDE.md, Diseño). Toda decoración lleva data-decor.
//   - Decoración estricta (data-decor, p. ej. las franjas de poste): nunca debajo de un texto. Saca la
//     pantalla con y sin ella y compara los píxeles debajo de cada texto: si cambian, falla.
//   - Fotos de fondo y reflejo tenue (data-decor="foto" / "reflejo"): pueden ir debajo de un texto si el
//     contraste es de 4,5:1 o más contra el píxel más claro Y el más oscuro que tiene debajo. Para medirlo,
//     saca la pantalla sin textos (con y sin esa decoración, para saber qué textos la tienen debajo).
// Prueba varios anchos (celular chico a escritorio), con y sin marca propia.
//
// Requiere la app en localhost:3000 y las cuentas del seed (como scripts/screenshots.mjs).
// Uso: node scripts/decor-check.mjs              → todas las pantallas
//      node scripts/decor-check.mjs inicio       → solo las que contienen «inicio»
//      DECOR_OUT=carpeta node scripts/decor-check.mjs → guarda las capturas con problemas
//      (con DECOR_ALL=1, todas)
//      MARCAS="cleo nombre logo" → con qué marcas de Lavalle (por defecto, las tres; brand-variants.mjs)
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { forEachBrand } from "./brand-variants.mjs";
import { openBrowser } from "./cdp-lib.mjs";

const PORT = process.env.SHOT_PORT ?? "3000";
const HOST = `lavalle.localhost:${PORT}`;
const OUT = process.env.DECOR_OUT;
if (OUT) mkdirSync(OUT, { recursive: true });

const C = "cliente02@e2e.test";
const OWNER = "dueno@barberialavalle.test";
const PHONES = [320, 360, 375, 390, 430];
const WIDE = [768, 1024, 1440];
const page = (name, url, as, widths, extra = {}) => ({ name, url, as, widths, ...extra });
const PAGES = [
  // Bienvenida (foto + logo): se deja quieta en pantalla y se miden solo sus textos.
  page("bienvenida", `http://${HOST}/`, null, [...PHONES, ...WIDE], { welcome: true }),
  page("cleo-bienvenida", `http://localhost:${PORT}/`, null, [320, 375, 430, 768, 1440], { noBrand: true, welcome: true }),
  page("inicio-clienta", `http://${HOST}/`, C, [...PHONES, ...WIDE], { clientLogin: true }),
  page("inicio-sin-sesion", `http://${HOST}/`, null, [...PHONES, ...WIDE]),
  page("servicios", `http://${HOST}/servicios`, C, [...PHONES, 768, 1440], { clientLogin: true }),
  page("reservar-barbero", `http://${HOST}/reservar/31000000-0000-4000-a000-000000000001`, C, [...PHONES, 768], { clientLogin: true }),
  page("turnos", `http://${HOST}/reservar/31000000-0000-4000-a000-000000000001?p=any`, C, [...PHONES, 768, 1440], { clientLogin: true }),
  page("reservar", `http://${HOST}/reservar`, C, [...PHONES, 768], { clientLogin: true }),
  page("mi-ficha", `http://${HOST}/mi-ficha`, C, [...PHONES, 768], { clientLogin: true }),
  page("mis-turnos", `http://${HOST}/mis-turnos`, C, [...PHONES, 768], { clientLogin: true }),
  page("ingresar", `http://${HOST}/ingresar`, null, [...PHONES, 768, 1440]),
  page("panel-login", `http://${HOST}/admin/login`, null, [...PHONES, 1440]),
  page("panel-inicio", `http://${HOST}/admin`, OWNER, [375, 390, 768, 1024, 1440]),
  page("panel-turnos", `http://${HOST}/admin/turnos`, OWNER, [375, 1440]),
  page("panel-marca", `http://${HOST}/admin/marca`, OWNER, [320, 375, 1440]),
  page("cleo", `http://localhost:${PORT}/`, null, [320, 375, 430, 640, 768, 1024, 1440], { noBrand: true }),
  page("cleo-admin", `http://admin.localhost:${PORT}/login`, null, [320, 375, 768, 1440], { noBrand: true }),
];
const only = process.argv[2];
const SELECTED = PAGES.filter((p) => !only || p.name.includes(only));

const { send, evaluate, signIn, open, close } = await openBrowser(9334);

// Rectángulos de cada texto visible (en px CSS, relativos a la página), dentro de `scope` (por defecto, todo).
// El color con el que se mide el contraste es el del texto, o el de data-contrast-color (texto con degradé).
const textRects = (scope = "body") => `(() => {
  const out = [];
  const root = document.querySelector(${JSON.stringify(scope)}) ?? document.body;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.textContent.trim();
    if (!t) continue;
    const el = n.parentElement;
    if (!el || el.closest("[data-decor],[aria-hidden=true],script,style,noscript,[hidden],.sr-only")) continue;
    const cs = getComputedStyle(el);
    const color = el.closest("[data-contrast-color]")?.getAttribute("data-contrast-color") ?? cs.color;
    if (cs.visibility !== "visible" || Number(cs.opacity) === 0) continue;
    // Recorte de los contenedores con overflow oculto (un nombre truncado con «…» no ocupa su texto entero).
    let clip = { l: -Infinity, t: -Infinity, r: Infinity, b: Infinity };
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.overflowX !== "visible" || s.overflowY !== "visible") {
        const c = a.getBoundingClientRect();
        clip = { l: Math.max(clip.l, c.left), t: Math.max(clip.t, c.top), r: Math.min(clip.r, c.right), b: Math.min(clip.b, c.bottom) };
      }
    }
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r0 of range.getClientRects()) {
      const l = Math.max(r0.left, clip.l), tp = Math.max(r0.top, clip.t), rt = Math.min(r0.right, clip.r), bt = Math.min(r0.bottom, clip.b);
      if (rt - l < 2 || bt - tp < 2) continue;
      out.push({ text: t.slice(0, 40), color, x: l + scrollX, y: tp + scrollY, w: rt - l, h: bt - tp });
    }
  }
  // También los logos con texto (el logo de NAVA y la de la barbería): no son decoración.
  for (const el of root.querySelectorAll("[data-brand-text]")) {
    const r = el.getBoundingClientRect();
    // El logo de NAVA (SVG) se mide con el color más oscuro de su degradé; un logo subido (imagen), sin contraste.
    const color = el.tagName.toLowerCase() === "svg" ? "rgb(173, 156, 141)" : null;
    if (r.width > 2 && r.height > 2) out.push({ text: "(logo) " + (el.getAttribute("data-brand-text") || ""), color, x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height });
  }
  return out;
})()`;

async function shot() {
  const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  return sharp(Buffer.from(data, "base64")).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
}

let problems = 0;
try {
  problems = await forEachBrand(async (marca) => {
    let found = 0;
    for (const p of SELECTED) {
      // NAVA Admin y la página de NAVA no tienen marca de barbería: una sola vez.
      if (p.noBrand && marca !== "cleo") continue;
      found += await checkPage(p, marca);
    }
    return found;
  });
} finally {
  close();
}
console.log(problems ? `\n${problems} textos con decoración debajo o sin contraste sobre una foto`
  : "\nNinguna decoración debajo de un texto (y contraste de 4,5:1 sobre fotos y reflejos)");
process.exit(problems ? 1 : 0);

async function checkPage(p, marca) {
  let count = 0;
  await signIn(p.as, p.clientLogin);
  for (const width of p.widths) {
    await open(p.url, width);
    // La bienvenida ya se dio por vista en esta sesión (cdp-lib): se vuelve a mostrar, quieta (sin animaciones).
    if (p.welcome) {
      // Es fija y ocupa la pantalla: con el alto de un celular o de una ventana, no el de toda la página.
      await send("Emulation.setDeviceMetricsOverride", { width, height: width < 600 ? 812 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await evaluate(`document.documentElement.removeAttribute("data-welcome-seen")`);
      await new Promise((r) => setTimeout(r, 400));
    }
    const rects = await evaluate(textRects(p.welcome ? ".cleo-welcome" : "body"));
    const a = await shot();
    const style = (id, css) => evaluate(`(() => { const s = document.createElement("style"); s.id = ${JSON.stringify(id)}; s.textContent = ${JSON.stringify(css)}; document.head.append(s); })()`);
    const settle = () => new Promise((r) => setTimeout(r, 300));
    // 1) Sin la decoración estricta (las fotos y el reflejo quedan)
    await style("__nodecor", '[data-decor]:not([data-decor="foto"]):not([data-decor="reflejo"]){visibility:hidden!important}');
    await settle();
    const b = await shot();
    // 2) Sin textos (queda lo que hay debajo de cada uno), con y sin las fotos y el reflejo. El texto con degradé
    //    (data-contrast-color) se pinta con un fondo recortado a las letras: ese fondo también se saca.
    await style("__notext", "*{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important}[data-brand-text]{visibility:hidden!important}[data-contrast-color]{background:none!important}");
    await settle();
    const c = await shot();
    await style("__nophoto", "[data-decor]{visibility:hidden!important}");
    await settle();
    const d = await shot();
    const W = a.info.width;
    const found = [];
    const box = (r) => [Math.max(0, Math.floor(r.x)), Math.min(W, Math.ceil(r.x + r.w)), Math.max(0, Math.floor(r.y)), Math.min(a.info.height, Math.ceil(r.y + r.h))];
    const changed = (p1, p2, r) => {
      const [x0, x1, y0, y1] = box(r);
      let diff = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = (y * W + x) * 4;
        if (Math.abs(p1.data[i] - p2.data[i]) + Math.abs(p1.data[i + 1] - p2.data[i + 1]) + Math.abs(p1.data[i + 2] - p2.data[i + 2]) > 24) diff++;
      }
      return diff;
    };
    for (const r of rects) {
      const diff = changed(a, b, r);
      if (diff >= 6) {
        found.push(`«${r.text}» (${diff} px)`);
        continue;
      }
      // ¿Tiene una foto o el reflejo debajo? Contraste contra lo más claro y lo más oscuro de debajo.
      const fg = r.color && rgb(r.color);
      if (!fg || changed(c, d, r) < 6) continue;
      const [x0, x1, y0, y1] = box(r);
      let lo = Infinity, hi = -Infinity;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = (y * W + x) * 4;
        const L = lum([c.data[i], c.data[i + 1], c.data[i + 2]]);
        lo = Math.min(lo, L);
        hi = Math.max(hi, L);
      }
      const worst = Math.min(ratio(lum(fg), lo), ratio(lum(fg), hi));
      if (worst < 4.5) found.push(`«${r.text}» sobre foto/reflejo: contraste ${worst.toFixed(2)}:1`);
    }
    const name = `${marca}-${p.name}-${width}.png`;
    if (found.length) {
      count += found.length;
      console.log(`FAIL  ${p.name} @${width} [${marca}]: ${[...new Set(found)].join(", ")}`);
      if (OUT) writeFileSync(join(OUT, name), await sharp(a.data, { raw: a.info }).png().toBuffer());
    } else {
      console.log(`ok    ${p.name} @${width} [${marca}]`);
      if (OUT && process.env.DECOR_ALL) writeFileSync(join(OUT, name), await sharp(a.data, { raw: a.info }).png().toBuffer());
    }
  }
  return count;
}

function rgb(css) {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(css);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
/** Luminancia relativa (WCAG). */
function lum([r, g, b]) {
  const f = (v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function ratio(a, b) {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
