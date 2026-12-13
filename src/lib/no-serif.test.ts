import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * NAVA usa UNA sola letra, sin serifa: Outfit, como `pantallas-2` (sitio, login, panel, NAVA Admin y emails).
 * La serif heredada de la copia original se borró; este test falla si vuelve a aparecer en el código, los
 * estilos o las plantillas de email.
 */
const root = join(__dirname, "../..");
const SELF = relative(root, __filename).replace(/\\/g, "/");

function files(dir: string, exts: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p, exts) : exts.test(name) ? [p] : [];
  });
}

const scanned = [
  ...files(join(root, "src"), /\.(tsx?|css|html)$/),
  ...files(join(root, "supabase/templates"), /\.html$/),
].filter((p) => relative(root, p).replace(/\\/g, "/") !== SELF);

// Familias con serifa conocidas, la utilidad de Tailwind y pilas CSS que terminan en `serif` (no `sans-serif`).
const FORBIDDEN: [string, RegExp][] = [
  ["fuente con serifa", /cormorant|garamond|playfair|georgia|times new roman|merriweather|lora\b|ui-serif/i],
  ["utilidad font-serif / font-heading", /(?<![\w-])font-(serif|heading)\b/],
  ["pila de letras con serif", /(?<!sans-)\bserif\s*[;,"'`)]/],
];

describe("sin letra con serifa en toda la app", () => {
  it("revisa archivos", () => {
    expect(scanned.length).toBeGreaterThan(100);
  });
  it.each(FORBIDDEN)("%s", (_label, re) => {
    const hits = scanned.filter((p) => re.test(readFileSync(p, "utf8"))).map((p) => relative(root, p));
    expect(hits).toEqual([]);
  });
  it("la letra de la app es Outfit (títulos incluidos)", () => {
    const css = readFileSync(join(root, "src/app/globals.css"), "utf8");
    expect(css).toMatch(/--font-sans: var\(--font-outfit\)/);
    expect(css).toMatch(/--font-serif: initial;/);
    expect(readFileSync(join(root, "src/app/layout.tsx"), "utf8")).not.toMatch(/Cormorant/);
  });
});
