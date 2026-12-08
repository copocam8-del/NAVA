import { cn } from "cn";
import { CLEO_LOGO_LETTERS, CLEO_LOGO_VIEWBOX, CLEO_MARK_D, CLEO_MARK_VIEWBOX } from "@/components/cleo/cleo-logo-paths";

/*
 * Logo de NAVA: redibujado de docs/referencias/logo.jpg (trazos en cleo-logo-paths.ts), fondo
 * transparente, relleno con el degradé metálico del tema (definido una sola vez en svg-defs.tsx
 * como "cleo-logo-g", con un reflejo diagonal en cada letra). Es ancho (≈ 5,3 : 1): conviene darle tamaño por el ancho.
 */

/** Logo completo de NAVA (marca por defecto de todas las barberías, NAVA Admin y nava.example). */
export function CleoLogo({ className, title = "NAVA" }: { className?: string; title?: string }) {
  return (
    <svg data-brand-text={title} viewBox={CLEO_LOGO_VIEWBOX} role="img" aria-label={title}
      className={cn("h-auto w-auto drop-shadow-[0_2px_8px_rgb(0_0_0/0.55)]", className)}>
      {/* Una letra por trazo: el degradé (objectBoundingBox) hace el reflejo en cada letra, como el original */}
      {CLEO_LOGO_LETTERS.map((d) => <path key={d} d={d} fill="url(#cleo-logo-g)" />)}
    </svg>
  );
}

/** Solo la N, para lugares chicos. */
export function CleoMark({ className }: { className?: string }) {
  return (
    <svg viewBox={CLEO_MARK_VIEWBOX} aria-hidden className={cn("h-auto w-auto", className)}>
      <path d={CLEO_MARK_D} fill="url(#cleo-logo-g)" fillRule="evenodd" />
    </svg>
  );
}
