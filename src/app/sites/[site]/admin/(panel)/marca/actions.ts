"use server";

import { revalidatePath } from "next/cache";
import { can, currentStaff } from "@/lib/auth";
import { uploadBlocked } from "@/lib/auth-throttle";
import { type Brand, checkBrand, parseBrand } from "@/lib/brand";
import { IMAGE_ERRORS, IMAGE_INPUT_MAX_BYTES, processImage } from "@/lib/image";
import { isHexColor } from "@/lib/color";
import { serverSupabase } from "@/lib/supabase/server";

export type BrandState = { error?: string; ok?: string } | undefined;

/**
 * Guarda colores, qué se muestra (logo o nombre), logo e ícono de la app de la barbería del HOST actual. Valida acá para dar mensajes
 * claros; la base vuelve a validar todo (app.validate_brand) y Storage solo deja
 * escribir en la carpeta de la barbería con settings.manage.
 */
export async function saveBrandAction(_prev: BrandState, formData: FormData): Promise<BrandState> {
  const ctx = await currentStaff();
  if (!ctx || !can(ctx, "settings.manage")) return { error: "No tenés permiso para cambiar la marca." };

  // Marca propia: sin esto la barbería se ve con la marca NAVA (se guarda igual lo cargado).
  const brand: Brand = { enabled: formData.get("enabled") === "on" };
  for (const key of ["primary", "accent", "background"] as const) {
    const raw = String(formData.get(key) ?? "").trim();
    if (!raw) continue; // vacío = usar el color por defecto
    if (!isHexColor(raw)) return { error: "Uno de los colores no es válido." };
    brand[key] = raw.toLowerCase();
  }
  const issues = checkBrand(brand);
  if (issues.length > 0) return { error: issues.map((i) => i.message).join(" ") };

  // «Qué se muestra» con marca propia: el logo o el nombre, nunca los dos.
  const show = formData.get("show");
  if (show !== "logo" && show !== "name") return { error: "Elegí qué se muestra: el logo o el nombre." };

  const supabase = await serverSupabase();
  const { data: current, error: readError } = await supabase
    .from("tenant_settings")
    .select("brand")
    .eq("tenant_id", ctx.tenantId)
    .single();
  if (readError) return { error: "No pudimos leer la marca actual. Probá de nuevo." };
  const previous = parseBrand(current.brand);

  const logoFile = pickedFile(formData.get("logo"));
  const iconFile = pickedFile(formData.get("icon"));
  const removeLogo = formData.get("remove_logo") === "on";
  const removeIcon = formData.get("remove_icon") === "on";
  // Antes de subir nada: «Logo» necesita un logo (la base también lo exige).
  if (show === "logo" && !logoFile && (!previous.logo_path || removeLogo)) {
    return { error: "Elegiste mostrar el logo, pero no hay ningún logo cargado. Subí uno o elegí «Nombre»." };
  }
  for (const f of [logoFile, iconFile]) if (f && f.size > IMAGE_INPUT_MAX_BYTES) return { error: IMAGE_ERRORS.tooBig };
  if (logoFile || iconFile) {
    const blocked = await uploadBlocked(ctx.user.id);
    if (blocked) return { error: blocked };
  }

  const uploaded: string[] = [];
  const discard = async () => {
    if (uploaded.length) await supabase.storage.from("brand").remove(uploaded);
  };
  for (const [kind, file] of [["logo", logoFile], ["icon", iconFile]] as const) {
    if (!file) continue;
    const label = kind === "logo" ? "El logo" : "El ícono";
    // Sprint 10 · §12: hasta 10 MB de entrada; se guarda en WebP de 1024 px, con transparencia.
    const out = await processImage(new Uint8Array(await file.arrayBuffer()), "logo");
    if ("error" in out) {
      await discard();
      return { error: out.error.replace("La foto", label) };
    }
    const { data: fits } = await supabase.rpc("storage_allows", { p_tenant: ctx.tenantId, p_bytes: out.bytes.length });
    if (fits === false) {
      await discard();
      return { error: "Se llenó el espacio de tu plan para fotos y comprobantes. Borrá fotos que no uses o escribile a NAVA para ampliarlo." };
    }
    // Siempre en la carpeta de la barbería del host (la base y Storage lo vuelven a exigir).
    const path = `${ctx.tenantId}/${kind}-${crypto.randomUUID()}.${out.ext}`;
    const { error } = await supabase.storage.from("brand").upload(path, out.bytes, { contentType: out.mime, upsert: false });
    if (error) {
      console.error(`upload ${kind}`, error.message);
      await discard();
      return { error: kind === "logo" ? "No pudimos subir el logo. Probá de nuevo." : "No pudimos subir el ícono. Probá de nuevo." };
    }
    uploaded.push(path);
    if (kind === "logo") brand.logo_path = path;
    else brand.icon_path = path;
  }
  if (!logoFile && previous.logo_path && !removeLogo) brand.logo_path = previous.logo_path;
  if (!iconFile && previous.icon_path && !removeIcon) brand.icon_path = previous.icon_path;
  // Se guarda solo si no es lo de siempre (logo si hay, si no nombre; ver brandShows): así una marca
  // sin cambios se sigue pudiendo guardar en una base todavía sin la migración 20261202000400.
  if (show !== (brand.logo_path ? "logo" : "name")) brand.show = show;

  const { error } = await supabase.from("tenant_settings").update({ brand }).eq("tenant_id", ctx.tenantId);
  if (error) {
    await discard();
    // Base sin la migración 20261202000400 (Render publica el código antes del db push).
    if (error.code === "22023" && /desconocido/.test(error.message)) {
      return { error: "Todavía no se puede guardar esta opción: falta una actualización de NAVA. Probá de nuevo en un rato." };
    }
    if (error.code === "22023") return { error: error.message };
    console.error("update brand", error.code, error.message);
    return { error: "No pudimos guardar la marca. Probá de nuevo." };
  }

  // El logo o ícono anterior ya no se usa: se borra (si falla, solo queda un archivo huérfano).
  const unused = [previous.logo_path, previous.icon_path].filter((p) => p && p !== brand.logo_path && p !== brand.icon_path) as string[];
  if (unused.length) {
    const { error: removeError } = await supabase.storage.from("brand").remove(unused);
    if (removeError) console.error("remove old brand files", removeError.message);
  }

  revalidatePath("/", "layout");
  return { ok: "Listo, guardamos la marca. Ya se ve en el sitio y en el panel." };
}

/** El archivo elegido en un campo (o null si no eligieron ninguno). */
function pickedFile(v: FormDataEntryValue | null): File | null {
  return v instanceof File && v.size > 0 ? v : null;
}
