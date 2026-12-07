// Control de «la decoración nunca pasa por debajo de un texto» (CLAUDE.md, Diseño).
// Saca cada pantalla dos veces, con y sin la decoración (todo lo marcado con data-decor: seda,
// reflejos, estrellas), y compara los píxeles debajo de cada texto. Si cambian, hay decoración
// debajo de ese texto. Prueba varios anchos (celular chico a escritorio), con y sin marca propia.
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

const C = "clienta02@e2e.test";
const OWNER = "dueno@barberialavalle.test";
const PHONES = [320, 360, 375, 390, 430];
const WIDE = [768, 1024, 1440];
const page = (name, url, as, widths, extra = {}) => ({ name, url, as, widths, ...extra });
const PAGES = [
  page("inicio-clienta", `http://${HOST}/`, C, [...PHONES, ...WIDE], { clientLogin: true }),
  page("inicio-sin-sesion", `http://${HOST}/`, null, [...PHONES, ...WIDE]),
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

// Rectángulos de cada texto visible (en px CSS, relativos a la página).
const TEXT_RECTS = `(() => {
  const out = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.textContent.trim();
    if (!t) continue;
    const el = n.parentElement;
    if (!el || el.closest("[data-decor],[aria-hidden=true],script,style,noscript,[hidden],.sr-only")) continue;
    const cs = getComputedStyle(el);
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
      out.push({ text: t.slice(0, 40), x: l + scrollX, y: tp + scrollY, w: rt - l, h: bt - tp });
    }
  }
  // También los logos con texto (el logo de NAVA y la de la barbería): no son decoración.
  for (const el of document.querySelectorAll("[data-brand-text]")) {
    const r = el.getBoundingClientRect();
    if (r.width > 2 && r.height > 2) out.push({ text: "(logo) " + (el.getAttribute("data-brand-text") || ""), x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height });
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
console.log(problems ? `\n${problems} textos con decoración debajo` : "\nNinguna decoración debajo de un texto");
process.exit(problems ? 1 : 0);

async function checkPage(p, marca) {
  let count = 0;
  await signIn(p.as, p.clientLogin);
  for (const width of p.widths) {
    await open(p.url, width);
    const rects = await evaluate(TEXT_RECTS);
    const a = await shot();
    await evaluate(`(() => { const s = document.createElement("style"); s.id = "__nodecor"; s.textContent = "[data-decor]{visibility:hidden!important}"; document.head.append(s); })()`);
    await new Promise((r) => setTimeout(r, 300));
    const b = await shot();
    const W = a.info.width;
    const found = [];
    for (const r of rects) {
      let diff = 0;
      const x0 = Math.max(0, Math.floor(r.x)), x1 = Math.min(W, Math.ceil(r.x + r.w));
      const y0 = Math.max(0, Math.floor(r.y)), y1 = Math.min(a.info.height, Math.ceil(r.y + r.h));
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * W + x) * 4;
          const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
          if (d > 24) diff++;
        }
      }
      if (diff >= 6) found.push(`«${r.text}» (${diff} px)`);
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
