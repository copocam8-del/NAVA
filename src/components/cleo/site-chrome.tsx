import { UserRound } from "lucide-react";
import Link from "next/link";
import { BrandLarge, type BrandInfo } from "@/components/cleo/brand";
import { BottomNav, type NavItem } from "@/components/cleo/nav";
import { SilkCorner } from "@/components/cleo/silk";

/**
 * Marco del sitio de una barbería para el cliente (celular primero), como la referencia:
 * seda brillante arriba a la derecha, marca (NAVA o la propia de la barbería), botón de cuenta y barra
 * de navegación abajo. Solo secciones que existen (D6).
 */
export function SiteChrome({
  brand,
  signedIn,
  items,
  children,
}: {
  brand: BrandInfo;
  signedIn: boolean;
  /** Secciones de la barra inferior (siteNav: solo las que existen). */
  items: NavItem[];
  children: React.ReactNode;
}) {
  return (
    <div className="relative isolate flex flex-1 flex-col overflow-x-clip bg-[radial-gradient(120%_60%_at_50%_0%,#131211,transparent_70%)]">
      <SilkCorner />
      <header className="mx-auto flex w-full max-w-2xl items-start justify-between gap-3 px-[1.4rem] pt-7">
        {/* La marca deja libre la esquina de la seda (SilkCorner): nunca pasa por debajo */}
        <Link href="/" className="max-w-[calc(100%-5.6rem)] min-w-0 flex-1 rounded-xl focus-visible:outline-2 focus-visible:outline-ring">
          <BrandLarge brand={brand} fit />
        </Link>
        <Link
          href={signedIn ? "/mi-ficha" : "/ingresar"}
          aria-label={signedIn ? "Mi cuenta" : "Ingresar"}
          className="mt-9 flex size-[2.9rem] shrink-0 items-center justify-center rounded-full border border-[#444241] bg-[#181716]/85 shadow-[inset_0_1px_0_rgb(255_240_230/0.08)] backdrop-blur"
        >
          <UserRound aria-hidden strokeWidth={1.5} className="size-6 text-foreground" />
        </Link>
      </header>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-7 px-[1.4rem] pt-8 pb-[var(--bottom-nav-space)]">{children}</main>
      <BottomNav items={items} />
    </div>
  );
}
