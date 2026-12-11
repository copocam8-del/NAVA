import { BottomNav, type NavItem } from "@/components/cleo/nav";

/**
 * Marco del inicio del sitio de una barbería (celular primero), como `pantallas-2`: fondo negro liso,
 * sin encabezado (la marca va en la bienvenida) y la barra de navegación abajo. Solo secciones que existen (D6).
 */
export function SiteChrome({
  items,
  children,
}: {
  /** Secciones de la barra inferior (siteNav: solo las que existen). */
  items: NavItem[];
  children: React.ReactNode;
}) {
  return (
    <div className="relative isolate flex flex-1 flex-col overflow-x-clip">
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-[1.875rem] pt-[2.35rem] pb-[var(--bottom-nav-space)]">{children}</main>
      <BottomNav items={items} />
    </div>
  );
}
