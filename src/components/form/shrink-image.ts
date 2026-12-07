/**
 * Achica en el navegador las fotos grandes antes de subirlas (Sprint 10 · §12, D11): las del
 * celular pesan 4 a 8 MB y así se ahorran datos móviles. El servidor igual las vuelve a procesar
 * (tamaño, WebP, sin metadatos), así que si el navegador no puede, se sube el original.
 */
export const SHRINK_FROM_BYTES = 3 * 1024 * 1024;

export async function shrinkImage(file: File, { maxSide = 2400, keepAlpha = false } = {}): Promise<File> {
  if (!file.type.startsWith("image/") || file.size <= SHRINK_FROM_BYTES) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const type = keepAlpha && file.type === "image/png" ? "image/png" : "image/jpeg";
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + (type === "image/png" ? ".png" : ".jpg"), { type });
  } catch {
    return file;
  }
}

/** Reemplaza el archivo elegido en el <input> por la versión achicada. */
export async function shrinkInput(el: HTMLInputElement, opts?: { maxSide?: number; keepAlpha?: boolean }): Promise<File | null> {
  const f = el.files?.[0];
  if (!f) return null;
  const small = await shrinkImage(f, opts);
  if (small !== f) {
    const dt = new DataTransfer();
    dt.items.add(small);
    el.files = dt.files;
  }
  return small;
}
