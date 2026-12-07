import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Sprint 10 · §13: el dominio sale de NEXT_PUBLIC_ROOT_DOMAIN. Ningún archivo de src/ puede tener
 * el dominio escrito a mano fuera de comentarios y tests (así, comprarlo es solo cambiar variables).
 */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
  });
}

describe("dominio desde una variable", () => {
  it("no hay el dominio de la plataforma (nava.example) ni *.onrender.com escritos en el código", () => {
    const offenders: string[] = [];
    for (const f of files(join(__dirname, ".."))) {
      readFileSync(f, "utf8").split(/\r?\n/).forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, "").replace(/^\s*\*.*$/, "").replace(/\/\*.*?\*\//g, "");
        if (/nava\.example|[a-z0-9-]+\.onrender\.com/i.test(code)) offenders.push(`${f}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
