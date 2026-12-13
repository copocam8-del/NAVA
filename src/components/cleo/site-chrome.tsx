import { BottomNav, type NavItem } from "@/components/cleo/nav";

/**
 * Marco del inicio del sitio de una barbería (celular primero, diseño A): negro liso, mucho aire y la barra de
 * navegación abajo. Solo secciones que existen (D6).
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
    <div className="nava-site relative isolate flex flex-1 flex-col overflow-x-clip">
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-8 pt-[2.1rem] pb-[var(--bottom-nav-space)]">{children}</main>
      <BottomNav items={items} />
    </div>
  );
}
