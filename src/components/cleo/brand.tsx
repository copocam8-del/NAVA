import { cn } from "cn";
import { CleoLogo, CleoMark } from "@/components/cleo/cleo-logo";

/*
 * Marca que se ve en el sitio y el panel de cada barbería (regla definitiva):
 *   - Por defecto, el logo completo de NAVA.
 *   - Si la barbería activó su marca propia (/admin/marca): su logo O su nombre en letra grande
 *     (lo que eligió en «Qué se muestra», nunca los dos), con el logo de NAVA chiquito debajo.
 */

/** `logoSrc` solo cuando se muestra el logo (studioBrand): con logo, no va el nombre. */
export type BrandInfo = { name: string; ownBrand: boolean; logoSrc: string | null };

function ByCleo({ small = false }: { small?: boolean }) {
  return small ? (
    <span className="flex items-center gap-1 text-[0.6rem] tracking-[0.2em] text-[#c9bcb2] uppercase">
      by <CleoLogo bold title="NAVA" className="h-[0.62rem] drop-shadow-none" />
    </span>
  ) : (
    <span className="mt-2 flex items-center gap-1.5 text-[0.7rem] tracking-[0.2em] text-[#c9bcb2] uppercase">
      by <CleoLogo title="NAVA" className="h-[0.85rem] drop-shadow-none" />
    </span>
  );
}

export { CleoLogo, CleoMark };

const champagneText = "bg-[linear-gradient(180deg,#fbf0e8_0%,#e8d2c3_45%,#b99c8b_100%)] bg-clip-text text-transparent";
/** El color más oscuro de ese degradé: con él mide el contraste scripts/decor-check.mjs (el texto es transparente). */
const CHAMPAGNE_DARKEST = "rgb(185, 156, 139)";

// Clases literales (Tailwind solo genera las que encuentra escritas) y su tamaño en rem.
const NAME_SIZES = [[6, "text-[3.6rem]", 3.6], [10, "text-[2.75rem]", 2.75], [14, "text-[2.25rem]", 2.25], [Infinity, "text-[1.85rem]", 1.85]] as const;
function nameSize(name: string) {
  const [, cls, rem] = NAME_SIZES.find(([max]) => name.length <= max)!;
  return { cls, rem };
}

/**
 * Con `fit`, la marca entra en el ancho que tiene (la caja es un contenedor de tamaño): el nombre
 * achica la letra para que su palabra más larga quepa (cqi) y el logo de NAVA se achica.
 * Así un encabezado puede reservarle lugar a otro elemento sin que el nombre pase por debajo.
 */
function fitFontSize(name: string, max: string): string {
  const longest = Math.max(4, ...name.split(/\s+/).map((w) => w.length));
  // Outfit semibold: ~0,66 em por letra en promedio (mayúsculas incluidas, con margen).
  return `min(${max}, ${(100 / (longest * 0.66)).toFixed(2)}cqi)`;
}

/** Marca grande (inicio del cliente, menú lateral del panel). */
export function BrandLarge({
  brand,
  align = "start",
  className,
  sizeClass,
  fit = false,
  fitMax,
  logoClass,
}: {
  brand: BrandInfo;
  align?: "start" | "center";
  className?: string;
  sizeClass?: string;
  /** Entrar en el ancho del contenedor (ver fitFontSize). */
  fit?: boolean;
  /** Con `fit`: tamaño máximo del nombre (CSS, p. ej. un clamp); por defecto, el de su largo. */
  fitMax?: string;
  /** Tamaño del logo de la barbería (cuando se muestra el logo en vez del nombre). */
  logoClass?: string;
}) {
  if (!brand.ownBrand) {
    // El logo es ancho (≈ 5,3 : 1): siempre por ancho, alto proporcional y sin pasar el contenedor.
    const h = align === "start" ? "h-auto w-[13rem] max-w-full" : "h-auto w-[11rem] max-w-full";
    const fitSize = align === "start" ? "h-auto w-[12rem] max-w-full" : "h-auto w-[11rem] max-w-full";
    return <CleoLogo className={cn(fit ? fitSize : h, className)} />;
  }
  const size = nameSize(brand.name);
  return (
    <div className={cn("flex flex-col", fit && "@container w-full", align === "center" ? "items-center text-center" : "items-start", className)}>
      {brand.logoSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={brand.logoSrc}
          alt={brand.name}
          className={cn("w-auto max-w-full object-contain", logoClass ?? "h-24 max-w-[min(15rem,100%)]")}
          data-brand-text={brand.name}
        />
      ) : (
        <span
          className={cn(!fit && (sizeClass ?? size.cls), champagneText, "max-w-full leading-[1] font-semibold tracking-[-0.01em] text-balance [overflow-wrap:anywhere]")}
          style={fit ? { fontSize: fitFontSize(brand.name, fitMax ?? `${size.rem}rem`) } : undefined}
          data-contrast-color={CHAMPAGNE_DARKEST}
          data-brand-name
        >
          {brand.name}
        </span>
      )}
      <ByCleo />
    </div>
  );
}

/** Marca compacta (barra superior del panel en el celular, cajón del menú). */
export function BrandCompact({ brand, className }: { brand: BrandInfo; className?: string }) {
  if (!brand.ownBrand) return <CleoLogo className={cn("h-auto w-[8.5rem]", className)} />;
  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      {brand.logoSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={brand.logoSrc} alt={brand.name} className="h-9 w-auto max-w-[150px] object-contain object-left" data-brand-text={brand.name} />
      ) : (
        <span className={cn("truncate text-[1.35rem] leading-tight font-semibold", champagneText)} data-contrast-color={CHAMPAGNE_DARKEST} data-brand-name>{brand.name}</span>
      )}
      <ByCleo small />
    </div>
  );
}
