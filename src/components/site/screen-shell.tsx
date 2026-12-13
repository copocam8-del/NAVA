import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { BottomNav } from "@/components/cleo/nav";
import { siteNav } from "@/lib/site-nav";

/**
 * Marco de las pantallas del cliente de `pantallas-2` (Servicios, Turnos, Mis turnos, Perfil): flecha atrás a la
 * izquierda, título centrado (h1 de barra: 1,25rem semibold) y la barra de abajo. Sin marca arriba (va en la
 * bienvenida) y fondo negro liso.
 */
export async function ScreenShell({
  slug,
  title,
  back = "/",
  hasServices,
  children,
}: {
  slug: string;
  title: string;
  back?: string;
  /** Para la barra: con `false`, sin «Servicios». */
  hasServices?: boolean;
  children: React.ReactNode;
}) {
  const { items } = await siteNav(slug, { hasServices });
  return (
    <div className="relative isolate flex flex-1 flex-col overflow-x-clip">
      <header className="mx-auto grid w-full max-w-2xl grid-cols-[2.75rem_1fr_2.75rem] items-center px-3 pt-[1.1rem]">
        <Link href={back} aria-label="Atrás" className="flex size-11 items-center justify-center rounded-full text-foreground hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-ring">
          <ChevronLeft aria-hidden strokeWidth={2} className="size-6" />
        </Link>
        <h1 className="truncate text-center text-[1.25rem] leading-tight font-semibold text-foreground">{title}</h1>
        <span />
      </header>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-3 px-[1.7rem] pt-[1.4rem] pb-[var(--bottom-nav-space)]">{children}</main>
      <BottomNav items={items} />
    </div>
  );
}
