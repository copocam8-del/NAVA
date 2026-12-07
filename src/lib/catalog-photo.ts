import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { uploadBlocked } from "@/lib/auth-throttle";
import { publicEnv } from "@/lib/env";
import { IMAGE_ERRORS, IMAGE_INPUT_MAX_BYTES, processImage } from "@/lib/image";

/**
 * Fotos de servicios, profesionales y productos (bucket público "catalog"). Se aceptan
 * fotos de hasta 10 MB: se comprimen a WebP de 1600 px y se les borran los metadatos
 * (Sprint 10 · §12). Se sube con la sesión de la persona (Storage solo deja escribir en la
 * carpeta de su estudio) y cuenta para el límite de 60 subidas por hora.
 */
export type PhotoKind = "services" | "professionals" | "products";

export function catalogPhotoUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return `${publicEnv().NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "")}/storage/v1/object/public/catalog/${path}`;
}

export async function uploadCatalogPhoto(
  supabase: SupabaseClient,
  tenantId: string,
  kind: PhotoKind,
  file: FormDataEntryValue | null,
  userId: string,
): Promise<{ path: string | null; error?: string }> {
  if (!(file instanceof File) || file.size === 0) return { path: null };
  if (file.size > IMAGE_INPUT_MAX_BYTES) return { path: null, error: IMAGE_ERRORS.tooBig };
  const blocked = await uploadBlocked(userId);
  if (blocked) return { path: null, error: blocked };
  const out = await processImage(new Uint8Array(await file.arrayBuffer()), "photo");
  if ("error" in out) return { path: null, error: out.error };
  // Sprint 11 · A3: espacio del plan.
  const { data: fits } = await supabase.rpc("storage_allows", { p_tenant: tenantId, p_bytes: out.bytes.length });
  if (fits === false) return { path: null, error: "Se llenó el espacio de tu plan para fotos y comprobantes. Borrá fotos que no uses o escribile a Cleo para ampliarlo." };

  const path = `${tenantId}/${kind}/${crypto.randomUUID()}.${out.ext}`;
  const { error } = await supabase.storage.from("catalog").upload(path, out.bytes, { contentType: out.mime, upsert: false });
  if (error) {
    console.error("upload catalog photo", error.message);
    return { path: null, error: "No pudimos subir la foto. Probá de nuevo." };
  }
  return { path };
}

export async function removeCatalogPhoto(supabase: SupabaseClient, path: string | null | undefined) {
  if (!path) return;
  const { error } = await supabase.storage.from("catalog").remove([path]);
  if (error) console.error("remove catalog photo", error.message);
}
