import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { BottomNav } from "@/components/cleo/nav";
import { siteNav } from "@/lib/site-nav";

/**
 * Marco de las pantallas del cliente de `pantallas-2` (Servicios, Turnos, Mis turnos, Perfil): flecha atrás a la
 * izquierda, título centrado (h1 de barra: 1,25rem semibold), un botón opcional a la derecha y la barra de abajo
 * (Turnos va sin barra, como la referencia). Sin marca arriba (va en la bienvenida) y fondo negro liso.
 */
export async function ScreenShell({
  slug,
  title,
  titleHidden = false,
  subtitle,
  back = "/",
  right,
  nav = true,
  hasServices,
  mainClassName,
  children,
}: {
  slug: string;
  title: string;
  /** El título queda solo para lectores de pantalla (Perfil: la referencia no lo muestra). */
  titleHidden?: boolean;
  /** Línea chica debajo del título (p. ej. el servicio y el barbero elegidos). */
  subtitle?: React.ReactNode;
  /** Sin `back`: sin flecha. */
  back?: string | null;
  right?: React.ReactNode;
  /** Barra de abajo (por defecto, sí). */
  nav?: boolean;
  /** Para la barra: con `false`, sin «Servicios». */
  hasServices?: boolean;
  mainClassName?: string;
  children: React.ReactNode;
}) {
  const items = nav ? (await siteNav(slug, { hasServices })).items : null;
  return (
    <div className="relative isolate flex flex-1 flex-col overflow-x-clip">
      <header className="mx-auto grid w-full max-w-2xl grid-cols-[2.75rem_1fr_2.75rem] items-center px-3 pt-[1.1rem]">
        {back ? (
          <Link href={back} aria-label="Atrás" className="flex size-11 items-center justify-center rounded-full text-foreground hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-ring">
            <ChevronLeft aria-hidden strokeWidth={2} className="size-6" />
          </Link>
        ) : <span />}
        <div className="flex min-w-0 flex-col items-center text-center">
          <h1 className={titleHidden ? "sr-only" : "max-w-full truncate text-[1.25rem] leading-tight font-semibold text-foreground"}>{title}</h1>
          {subtitle && <p className="max-w-full truncate text-[0.8rem] text-[#aaa29b]">{subtitle}</p>}
        </div>
        {right ?? <span />}
      </header>
      <main
        className={`relative mx-auto flex w-full max-w-2xl flex-1 flex-col gap-3 px-[1.7rem] pt-[1.4rem] ${items ? "pb-[var(--bottom-nav-space)]" : "pb-6"} ${mainClassName ?? ""}`}
      >
        {children}
      </main>
      {items && <BottomNav items={items} />}
    </div>
  );
}
