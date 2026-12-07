import "server-only";
import sharp from "sharp";
import { detectImageType } from "@/lib/brand";

/**
 * Compresión de imágenes al subirlas (Sprint 10 · §12, D11). Todas las fotos pasan por acá:
 * se mira el tipo real por los bytes, se gira según la foto, se achica, se convierte a WebP y se
 * **borran los metadatos** (el GPS del celular, S18). Volver a armar la imagen además neutraliza
 * archivos «disfrazados» de imagen.
 *
 * Memoria (Render Starter, 512 MB): libvips usa por defecto un hilo por núcleo y un caché de
 * operaciones; acá va con un solo hilo y sin caché, se procesa UNA foto a la vez en todo el
 * proceso (cola), se lee la cabecera antes de decodificar (límite de píxeles) y la foto se
 * decodifica y achica una sola vez: las calidades se prueban sobre los píxeles ya achicados.
 */
sharp.concurrency(1);
sharp.cache(false);

export type ImageKind = "photo" | "logo" | "receipt";

/** Lo que se acepta de entrada (las fotos del celular pesan 4 a 8 MB). */
export const IMAGE_INPUT_MAX_BYTES = 10 * 1024 * 1024;
/** Resolución máxima de entrada: 40 MP (un celular común saca 12 a 24 MP). */
export const IMAGE_INPUT_MAX_PIXELS = 40_000_000;

const SPEC: Record<ImageKind, { maxSide: number; quality: number[]; maxBytes: number; nearLossless?: boolean }> = {
  // Productos, servicios y profesionales: lado mayor 1600 px.
  photo: { maxSide: 1600, quality: [80, 70, 60], maxBytes: 1024 * 1024 },
  // Logos: 1024 px, casi sin pérdida, conservando la transparencia.
  logo: { maxSide: 1024, quality: [92, 85, 75], maxBytes: 1024 * 1024, nearLossless: true },
  // Comprobantes: 2000 px y buena calidad, para que se lean los números.
  receipt: { maxSide: 2000, quality: [85, 75, 65], maxBytes: 3 * 1024 * 1024 },
};

export type ProcessedImage = { bytes: Uint8Array<ArrayBuffer>; mime: "image/webp"; ext: "webp"; width: number; height: number };

/** Mensajes para la persona (sin detalles técnicos). */
export const IMAGE_ERRORS = {
  tooBig: "La foto pesa más de 10 MB. Probá con otra o con una captura de pantalla.",
  tooManyPixels: "La foto tiene demasiada resolución. Probá con otra o con una captura de pantalla.",
  type: "La foto tiene que ser JPG, PNG o WebP.",
  broken: "No pudimos leer la foto. Probá con otra.",
} as const;

// Cola: una foto a la vez en el proceso. Cada subida espera a la anterior (falle o no).
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
}

export function processImage(input: Uint8Array, kind: ImageKind): Promise<ProcessedImage | { error: string }> {
  if (input.length > IMAGE_INPUT_MAX_BYTES) return Promise.resolve({ error: IMAGE_ERRORS.tooBig });
  if (!detectImageType(input)) return Promise.resolve({ error: IMAGE_ERRORS.type });
  return oneAtATime(() => compress(input, kind));
}

async function compress(input: Uint8Array, kind: ImageKind): Promise<ProcessedImage | { error: string }> {
  const spec = SPEC[kind];
  try {
    // Solo la cabecera: no decodifica la foto.
    const meta = await sharp(input).metadata();
    if (!meta.width || !meta.height) return { error: IMAGE_ERRORS.broken };
    if (meta.width * meta.height > IMAGE_INPUT_MAX_PIXELS) return { error: IMAGE_ERRORS.tooManyPixels };

    // Decodificar, girar y achicar una sola vez (con JPEG/WebP libvips ya lee la foto achicada).
    const { data: pixels, info } = await sharp(input, { limitInputPixels: IMAGE_INPUT_MAX_PIXELS, failOn: "error", sequentialRead: true })
      .rotate()
      .resize({ width: spec.maxSide, height: spec.maxSide, fit: "inside", withoutEnlargement: true })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const raw = { width: info.width, height: info.height, channels: info.channels };

    for (const quality of spec.quality) {
      const data = await sharp(pixels, { raw })
        .webp({ quality, effort: 4, ...(spec.nearLossless && quality >= 90 ? { nearLossless: true } : {}) })
        .toBuffer();
      if (data.length <= spec.maxBytes) {
        return { bytes: new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer), mime: "image/webp", ext: "webp", width: info.width, height: info.height };
      }
    }
    return { error: IMAGE_ERRORS.tooBig };
  } catch {
    return { error: IMAGE_ERRORS.broken };
  }
}

/** Tamaños de ícono de la app instalable: Android/manifest (192, 512) y iPhone (apple-touch-icon, 180). */
export const APP_ICON_SIZES = [180, 192, 512] as const;
export type AppIconSize = (typeof APP_ICON_SIZES)[number];

/**
 * Ícono cuadrado de la app instalable (PNG opaco: el iPhone pinta de negro lo transparente).
 * `source` es una imagen que YA pasó por processImage (el ícono de la app del estudio) o el SVG de Cleo que
 * armamos nosotros. Si no es cuadrada, va centrada sobre `background` con margen. Usa la misma cola
 * que processImage (una imagen a la vez) y el mismo límite de píxeles.
 */
export function squareAppIcon(source: Uint8Array, size: AppIconSize, background: string): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!/^#[0-9a-f]{6}$/i.test(background) || !APP_ICON_SIZES.includes(size)) return Promise.resolve(null);
  return oneAtATime(async () => {
    try {
      const meta = await sharp(source, { limitInputPixels: IMAGE_INPUT_MAX_PIXELS }).metadata();
      if (!meta.width || !meta.height) return null;
      const square = Math.abs(meta.width - meta.height) / Math.max(meta.width, meta.height) < 0.02;
      // Cuadrado: ocupa todo. Si no: entra en el 80% del lado (margen para que no toque los bordes).
      const inner = square ? size : Math.round(size * 0.8);
      const logo = await sharp(source, { limitInputPixels: IMAGE_INPUT_MAX_PIXELS, density: meta.format === "svg" ? 300 : undefined })
        .resize({ width: inner, height: inner, fit: square ? "cover" : "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer();
      // sharp aplica el composite al final: se compone primero y después se saca la transparencia.
      const composed = await sharp({ create: { width: size, height: size, channels: 3, background } })
        .composite([{ input: logo, gravity: "center" }])
        .png()
        .toBuffer();
      const out = await sharp(composed).flatten({ background }).removeAlpha().png({ compressionLevel: 9 }).toBuffer();
      return new Uint8Array(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer);
    } catch {
      return null;
    }
  });
}
