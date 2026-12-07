import "server-only";
import type { BrandInfo } from "@/components/cleo/brand";
import { brandShows, logoUrl, usesOwnBrand } from "@/lib/brand";
import { publicEnv } from "@/lib/env";
import type { PublicStudio } from "@/lib/studio";

/**
 * URL pública del logo de la barbería, solo si activó su marca propia y eligió mostrar el logo
 * (si no, se ve NAVA, o su nombre).
 */
export function studioLogo(studio: PublicStudio): string | null {
  if (!usesOwnBrand(studio.brand) || brandShows(studio.brand) !== "logo") return null;
  return logoUrl(publicEnv().NEXT_PUBLIC_SUPABASE_URL, studio.brand);
}

/** Qué marca mostrar: NAVA por defecto, o la de la barbería si la activó (su logo O su nombre). */
export function studioBrand(studio: PublicStudio): BrandInfo {
  return { name: studio.name, ownBrand: usesOwnBrand(studio.brand), logoSrc: studioLogo(studio) };
}
