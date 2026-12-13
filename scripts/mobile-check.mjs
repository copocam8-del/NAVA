// Control del sitio de clientes en el celular: a 375 px (o los anchos de MOBILE_WIDTHS) no puede
// haber texto cortado, texto que se sale de su caja (un botón, una tarjeta), textos encimados ni
// algo que tape un texto, ni desplazamiento horizontal.
//
// Requiere la app en localhost:3000 y las cuentas del seed (como scripts/screenshots.mjs).
// Uso: node scripts/mobile-check.mjs            → todas las pantallas del cliente
//      node scripts/mobile-check.mjs ficha      → solo las que contienen «ficha»
//      MOBILE_WIDTHS="320 375" node scripts/mobile-check.mjs
//      MOBILE_OUT=carpeta → guarda la captura de las pantallas con problemas
//      MARCAS="cleo nombre logo" → con qué marcas de Lavalle (por defecto, las tres; brand-variants.mjs)
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openBrowser } from "./cdp-lib.mjs";
import { forEachBrand } from "./brand-variants.mjs";
import { supabaseAs } from "./e2e-lib.mjs";

const PORT = process.env.SHOT_PORT ?? "3000";
const HOST = `http://lavalle.localhost:${PORT}`;
const WIDTHS = (process.env.MOBILE_WIDTHS ?? "375").split(/\s+/).filter(Boolean).map(Number);
const OUT = process.env.MOBILE_OUT;
if (OUT) mkdirSync(OUT, { recursive: true });

const C = "cliente02@e2e.test";
const OWNER = "dueno@barberialavalle.test";
const SEMI = "31000000-0000-4000-a000-000000000001";
const sb = await supabaseAs(C);
const mine = (await sb.rpc("my_bookings", { p_slug: "lavalle" })).data ?? [];
const code = (mine.find((b) => b.status === "confirmed") ?? mine.find((b) => b.status === "pending_payment"))?.code;
const order = ((await sb.rpc("my_orders", { p_slug: "lavalle" })).data ?? [])[0]?.code;
const from = new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10);
const day = ((await sb.rpc("get_available_days", { p_slug: "lavalle", p_service: SEMI, p_professional: null, p_from: from, p_days: 14 })).data ?? [])
  .find((x) => x.slots > 0)?.day;
const slot = day ? ((await sb.rpc("get_available_slots", { p_slug: "lavalle", p_service: SEMI, p_professional: null, p_day: day })).data ?? [])[0] : null;
const confirm = slot ? `/reservar/confirmar?${new URLSearchParams({ s: SEMI, p: slot.professional_id ?? "any", t: slot.starts_at ?? slot })}` : null;

const P = (name, path, as = C) => ({ name, path, as });
const PAGES = [
  P("inicio", "/"),
  P("inicio-sin-sesion", "/", null),
  P("servicios", "/servicios"),
  P("reservar", "/reservar"),
  P("reservar-barbero", `/reservar/${SEMI}`),
  P("reservar-dia-hora", `/reservar/${SEMI}?p=any`),
  ...(slot ? [P("turnos-elegido", `/reservar/${SEMI}?${new URLSearchParams({ p: "any", dia: day, hora: slot.starts_at ?? slot })}`)] : []),
  ...(confirm ? [P("reservar-confirmar", confirm)] : []),
  ...(code ? [P("reserva", `/reserva/${code}`), P("reserva-cancelar", `/reserva/${code}/cancelar`), P("reserva-cambiar", `/reserva/${code}/cambiar`)] : []),
  P("mi-ficha", "/mi-ficha"),
  P("mis-turnos", "/mis-turnos"),
  P("mis-turnos-historial", "/mis-turnos?tab=historial"),
  P("ingresar", "/ingresar", null),
  P("registro", "/ingresar/registro", null),
  P("recuperar", "/ingresar/recuperar", null),
  P("tienda", "/tienda"),
  P("carrito", "/tienda/carrito"),
  P("compras", "/compras"),
  ...(order ? [P("compra", `/compras/${order}`)] : []),
  P("privacidad", "/privacidad", null),
  P("terminos", "/terminos", null),
  // La marca también en el panel: login, menú y la pantalla de Marca (vista previa e ícono)
  P("panel-login", "/admin/login", null),
  P("panel-marca", "/admin/marca", OWNER),
];
const only = process.argv[2];
const SELECTED = PAGES.filter((p) => !only || p.name.includes(only));

// Problemas de una pantalla (en el navegador).
const CHECK = `(() => {
  const problems = [];
  const vw = innerWidth;
  if (document.documentElement.scrollWidth > vw + 1) problems.push("desplazamiento horizontal (" + document.documentElement.scrollWidth + " px)");
  const painted = (a) => {
    const s = getComputedStyle(a);
    const bg = s.backgroundColor;
    const hasBg = bg && !/rgba\\(.*,\\s*0\\)$/.test(bg) && bg !== "transparent";
    return hasBg || s.backgroundImage !== "none" || parseFloat(s.borderTopWidth) > 0 || parseFloat(s.borderLeftWidth) > 0;
  };
  const items = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.textContent.trim();
    if (!t) continue;
    const el = n.parentElement;
    if (!el || el.closest("[aria-hidden=true],script,style,noscript,[hidden],.sr-only,template,option,select")) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility !== "visible" || Number(cs.opacity) === 0) continue;
    let clip = null, ellipsis = false, inScroll = false;
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.textOverflow === "ellipsis") ellipsis = true;
      // Lo que recorta (hidden/clip); en un eje con desplazamiento (auto/scroll), lo de afuera se
      // alcanza deslizando: no está cortado (la tira de días, por ejemplo).
      const cutX = s.overflowX === "hidden" || s.overflowX === "clip";
      const cutY = s.overflowY === "hidden" || s.overflowY === "clip";
      if (cutX || cutY) {
        const c = a.getBoundingClientRect();
        const cc = { l: cutX ? c.left : -Infinity, r: cutX ? c.right : Infinity, t: cutY ? c.top : -Infinity, b: cutY ? c.bottom : Infinity };
        clip = clip ? { l: Math.max(clip.l, cc.l), t: Math.max(clip.t, cc.t), r: Math.min(clip.r, cc.r), b: Math.min(clip.b, cc.b) } : cc;
      }
      if (s.overflowX === "auto" || s.overflowX === "scroll") { inScroll = true; break; }
    }
    // Caja que lo contiene (botón, tarjeta, campo): el primer ancestro pintado.
    let box = null;
    for (let a = el; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
      if (painted(a)) { box = a; break; }
    }
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (r.width < 2 || r.height < 2) continue;
      const label = t.slice(0, 50);
      if (clip && !ellipsis && (r.left < clip.l - 1 || r.right > clip.r + 1 || r.top < clip.t - 2 || r.bottom > clip.b + 2)) {
        problems.push("texto cortado: «" + label + "»");
        continue;
      }
      if (inScroll && (r.left < 0 || r.right > vw)) continue; // se ve deslizando la tira
      if (r.left < -1 || r.right > vw + 1) { problems.push("texto fuera de la pantalla: «" + label + "»"); continue; }
      if (box && !ellipsis) {
        const b = box.getBoundingClientRect();
        if (r.left < b.left - 1 || r.right > b.right + 1) problems.push("texto más ancho que su caja (" + box.tagName.toLowerCase() + "): «" + label + "»");
      }
      // ¿Algo lo tapa? Se mira el centro de la línea.
      const x = Math.min(vw - 1, Math.max(0, (r.left + r.right) / 2)), y = (r.top + r.bottom) / 2;
      const top = document.elementFromPoint(x, y);
      if (top && top !== el && !el.contains(top) && !top.contains(el) && !top.closest("[aria-hidden=true]")) {
        const fixed = (() => { for (let a = top; a; a = a.parentElement) if (getComputedStyle(a).position === "fixed") return true; return false; })();
        if (!fixed) problems.push("tapado por " + top.tagName.toLowerCase() + (top.className && typeof top.className === "string" ? "." + top.className.split(" ").slice(0, 2).join(".") : "") + ": «" + label + "»");
      }
      items.push({ el, label, r });
    }
  }
  // Textos encimados (de elementos distintos).
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i], b = items[j];
      if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 2 && h > 3) problems.push("textos encimados: «" + a.label + "» y «" + b.label + "»");
    }
  }
  return [...new Set(problems)];
})()`;

const { send, evaluate, signIn, open, screenshot, close } = await openBrowser(9335);
let total = 0;
try {
  total = await forEachBrand(async (marca) => {
    let found = 0;
    let lastAs;
    for (const p of SELECTED) {
      if (p.as !== lastAs) { await signIn(p.as, p.as !== OWNER); lastAs = p.as; }
      for (const width of WIDTHS) {
        await open(HOST + p.path, width);
        // Lo desplegable también tiene que entrar: se abren todos los <details>.
        await evaluate(`document.querySelectorAll("details").forEach((d) => { d.open = true; })`);
        await new Promise((r) => setTimeout(r, 300));
        const height = Math.min(4000, Math.ceil((await send("Page.getLayoutMetrics")).contentSize.height));
        await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
        await new Promise((r) => setTimeout(r, 300));
        const problems = await evaluate(CHECK);
        if (problems.length) {
          found += problems.length;
          console.log(`FAIL  ${p.name} @${width} [${marca}]\n      ${problems.join("\n      ")}`);
          if (OUT) writeFileSync(join(OUT, `${marca}-${p.name}-${width}.png`), await screenshot());
        } else {
          console.log(`ok    ${p.name} @${width} [${marca}]`);
        }
      }
    }
    return found;
  });
} finally {
  close();
}
console.log(total ? `\n${total} problemas` : "\nNada cortado ni superpuesto");
process.exit(total ? 1 : 0);
