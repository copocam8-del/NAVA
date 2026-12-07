// Chrome/Edge sin ventana por el protocolo de DevTools (sin dependencias), para los controles
// visuales (decor-check, mobile-check). Mismo enfoque que scripts/screenshots.mjs.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { F, login } from "./e2e-lib.mjs";

const BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

export async function openBrowser(port) {
  const browserPath = BROWSERS.find((p) => existsSync(p));
  if (!browserPath) throw new Error("No encontré Chrome ni Edge.");
  const profile = join(tmpdir(), `cleo-cdp-${port}-${Date.now()}`);
  const browser = spawn(browserPath, [
    "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run",
    "--hide-scrollbars", "--force-color-profile=srgb", "about:blank",
  ], { stdio: "ignore" });

  let target = null;
  for (let i = 0; i < 50 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((x) => x.type === "page")?.webSocketDebuggerUrl ?? null;
    } catch { /* arrancando */ }
    if (!target) await new Promise((r) => setTimeout(r, 200));
  }
  if (!target) throw new Error("El navegador no respondió");

  const ws = new WebSocket(target);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let seq = 0;
  const pending = new Map();
  const waiters = [];
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method) for (const w of [...waiters]) if (w.method === msg.method) { waiters.splice(waiters.indexOf(w), 1); w.resolve(msg); }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  const waitFor = (method) => new Promise((resolve) => waiters.push({ method, resolve }));
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result.value;

  await send("Page.enable");
  await send("Network.enable");
  // La bienvenida se ve una vez por sesión: acá se da por vista.
  await send("Page.addScriptToEvaluateOnNewDocument", { source: 'try{sessionStorage.setItem("cleo-welcome","1")}catch(e){}' });

  /** Sesión de una usuaria del seed (o ninguna) en el sitio de Lavalle. */
  async function signIn(as, clientLogin) {
    await send("Network.clearBrowserCookies");
    const cookies = as ? await login(F, as, clientLogin ? "/admin/invitacion?token=x" : undefined) : {};
    for (const [name, value] of Object.entries(cookies)) {
      await send("Network.setCookie", { name, value, domain: "lavalle.localhost", path: "/" });
    }
  }

  /** Abre la página a ese ancho y agranda la ventana al alto del contenido (hasta 4000 px). */
  async function open(url, width) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
    const loaded = waitFor("Page.loadEventFired");
    await send("Page.navigate", { url });
    await loaded;
    await new Promise((r) => setTimeout(r, 1200));
    const height = Math.min(4000, Math.ceil((await send("Page.getLayoutMetrics")).contentSize.height));
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await evaluate(`(() => { const s = document.createElement("style"); s.textContent = "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}"; document.head.append(s); })()`);
    await new Promise((r) => setTimeout(r, 500));
  }

  async function screenshot() {
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    return Buffer.from(data, "base64");
  }

  function close() { ws.close(); browser.kill(); }
  return { send, evaluate, signIn, open, screenshot, close };
}
