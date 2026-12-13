import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { BottomNav } from "@/components/cleo/nav";
import { siteNav } from "@/lib/site-nav";

/**
 * Marco de las pantallas del cliente con flecha atrás (diseño A: minimalista negro y champagne): arriba la flecha
 * (sin círculo) y un botón opcional a la derecha; debajo, el título grande en letra fina alineado a la izquierda y
 * una bajada opcional; la barra de abajo (Turnos va sin barra). Sin marca arriba ni fotos.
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
  /** El título queda solo para lectores de pantalla (Perfil). */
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
    <div className="nava-site relative isolate flex flex-1 flex-col overflow-x-clip">
      <header className="mx-auto flex min-h-[3.85rem] w-full max-w-2xl items-end justify-between px-4 pt-[1.1rem]">
        {back ? (
          <Link href={back} aria-label="Atrás" className="flex size-11 items-center justify-center rounded-full text-foreground hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-ring">
            <ChevronLeft aria-hidden strokeWidth={1.3} className="size-6" />
          </Link>
        ) : <span />}
        {right ?? <span />}
      </header>
      <main
        className={`relative mx-auto flex w-full max-w-2xl flex-1 flex-col gap-3 px-8 pt-3 ${items ? "pb-[var(--bottom-nav-space)]" : "pb-6"} ${mainClassName ?? ""}`}
      >
        <div className={titleHidden ? "sr-only" : "mb-3 flex flex-col gap-1.5"}>
          <h1 className="text-[2rem] leading-tight text-foreground [overflow-wrap:anywhere]">{title}</h1>
          {subtitle && <p className="text-[0.92rem] text-[var(--site-muted)] [overflow-wrap:anywhere]">{subtitle}</p>}
        </div>
        {children}
      </main>
      {items && <BottomNav items={items} />}
    </div>
  );
}
