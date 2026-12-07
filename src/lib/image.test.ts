import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { IMAGE_ERRORS, processImage } from "./image";

const jpegWithGps = () =>
  sharp({ create: { width: 4000, height: 3000, channels: 3, background: { r: 200, g: 120, b: 90 } } })
    .jpeg({ quality: 95 })
    .withExif({ IFD0: { Make: "Celular de prueba" }, IFD3: { GPSLatitudeRef: "S", GPSLatitude: "34/1 36/1 0/1", GPSLongitudeRef: "W", GPSLongitude: "58/1 22/1 0/1" } })
    .toBuffer();

describe("compresión de imágenes (Sprint 10 · §12)", () => {
  it("una foto de 4000 px queda en 1600 px, en WebP y sin metadatos (GPS)", async () => {
    const input = await jpegWithGps();
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const r = await processImage(new Uint8Array(input), "photo");
    if ("error" in r) throw new Error(r.error);
    expect(r.mime).toBe("image/webp");
    expect(Math.max(r.width, r.height)).toBe(1600);
    const meta = await sharp(Buffer.from(r.bytes)).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.exif).toBeUndefined();
    expect(r.bytes.length).toBeLessThanOrEqual(1024 * 1024);
  });

  it("un comprobante queda en 2000 px como máximo", async () => {
    const r = await processImage(new Uint8Array(await jpegWithGps()), "receipt");
    if ("error" in r) throw new Error(r.error);
    expect(Math.max(r.width, r.height)).toBe(2000);
  });

  it("un logo PNG con transparencia la conserva", async () => {
    const png = await sharp({ create: { width: 600, height: 300, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const r = await processImage(new Uint8Array(png), "logo");
    if ("error" in r) throw new Error(r.error);
    const meta = await sharp(Buffer.from(r.bytes)).metadata();
    expect(meta.hasAlpha).toBe(true);
    expect(r.width).toBe(600); // no agranda
  });

  it("rechaza lo que no es imagen (aunque diga .png) y lo que pesa más de 10 MB", async () => {
    expect(await processImage(new TextEncoder().encode("<html><script>alert(1)</script></html>"), "photo")).toEqual({ error: IMAGE_ERRORS.type });
    expect(await processImage(new Uint8Array(11 * 1024 * 1024), "photo")).toEqual({ error: IMAGE_ERRORS.tooBig });
  });

  it("rechaza fotos de más de 40 MP sin decodificarlas", async () => {
    const huge = await sharp({ create: { width: 8000, height: 6000, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png({ compressionLevel: 9 }).toBuffer();
    expect(await processImage(new Uint8Array(huge), "photo")).toEqual({ error: IMAGE_ERRORS.tooManyPixels });
  });

  it("varias fotos a la vez se procesan de a una y salen todas (aunque una falle)", async () => {
    const input = new Uint8Array(await jpegWithGps());
    const fake = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]);
    const out = await Promise.all([processImage(input, "photo"), processImage(fake, "photo"), processImage(input, "receipt")]);
    expect("error" in out[0]).toBe(false);
    expect(out[1]).toEqual({ error: IMAGE_ERRORS.broken });
    expect("error" in out[2]).toBe(false);
  });

  it("una imagen rota con cabecera de PNG no pasa", async () => {
    const fake = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(await processImage(fake, "photo")).toEqual({ error: IMAGE_ERRORS.broken });
  });
});
